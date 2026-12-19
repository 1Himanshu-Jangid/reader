const fs = require('fs');
const path = require('path');
const http = require('http');
const { EventEmitter } = require('events');
const { spawn, execFile } = require('child_process');
const express = require('express');
const { WebSocketServer } = require('ws');

const { loadConfig, saveConfig, toPublicConfig, speedToRate, resolveVoice } = require('./services/config');
const { AUDIO_DIR, INDIAN_VOICES, synthesizeToFile, cleanTextForSpeech, splitForTts } = require('./services/tts');
const { streamCircleSelection, askFollowUp, testApiKey } = require('./services/gemini');

const PORT = process.env.PORT || 4789;
const HOST = '127.0.0.1';
const TEMP_DIR = path.join(__dirname, 'temp');
const CIRCLE_CROP_PATH = path.join(TEMP_DIR, 'circle-crop.jpg');
const HOTKEY_SCRIPT = path.join(__dirname, 'scripts', 'hotkey.ps1');
const STARTUP_SHORTCUT_PATH = path.join(
  process.env.APPDATA || '',
  'Microsoft',
  'Windows',
  'Start Menu',
  'Programs',
  'Startup',
  'Sunoo AI Reader.lnk'
);
const LOG_PATH = path.join(TEMP_DIR, 'sunoo.log');

if (!fs.existsSync(TEMP_DIR)) fs.mkdirSync(TEMP_DIR, { recursive: true });

function writeLog(msg) {
  try {
    fs.appendFileSync(LOG_PATH, `[${new Date().toISOString()}] ${msg}\n`, 'utf8');
  } catch (_) {}
}

const serverEvents = new EventEmitter();

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use('/audio', express.static(AUDIO_DIR));
app.get('/icon.png', (req, res) => {
  res.sendFile(path.join(__dirname, 'assets', 'sunoo.png'));
});
app.get('/circle-crop.jpg', (req, res) => {
  if (!fs.existsSync(CIRCLE_CROP_PATH)) return res.status(404).end();
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(CIRCLE_CROP_PATH);
});
app.use(express.static(path.join(__dirname, 'public')));

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

let hotkeyProc = null;
let nativePlayToken = 0;
let nativeDoneResolvers = new Map();
let isNativePlaying = false;
let isNativePaused = false;
let currentSpeedRatio = loadConfig().speechSpeed || 1.05;
let activeCircleAbort = null;
let electronHooks = null;
let hotkeyStatus = 'stopped';

function setElectronHooks(hooks) {
  electronHooks = hooks;
}

function broadcast(payload) {
  const raw = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(raw);
  }
}

function setStatus(phase, message, shortMessage = '') {
  const payload = {
    type: 'status',
    phase,
    message,
    shortMessage: shortMessage || message,
    isPaused: isNativePaused,
    speedRatio: currentSpeedRatio
  };
  broadcast(payload);
  serverEvents.emit('status', payload);
}

function playBeep(freq = 784, durationMs = 75) {
  try {
    const p = spawn(
      'powershell.exe',
      ['-NoProfile', '-Command', `[console]::beep(${freq}, ${durationMs})`],
      { windowsHide: true }
    );
    p.on('error', () => {});
  } catch (_) {}
}

function stopNativeAudio() {
  nativePlayToken++;
  if (activeCircleAbort) {
    try { activeCircleAbort.abort(); } catch (_) {}
    activeCircleAbort = null;
  }
  const wasActive = isNativePlaying;
  isNativePlaying = false;
  isNativePaused = false;
  for (const [, resFn] of nativeDoneResolvers) {
    try { resFn(false); } catch (_) {}
  }
  nativeDoneResolvers.clear();
  serverEvents.emit('audio_cmd', { cmd: 'stop' });
  broadcast({ type: 'force_stop' });
  if (wasActive) {
    setStatus('idle', 'Stopped', 'Stopped');
    writeLog('Playback stopped');
  }
  return wasActive;
}

function pauseNativeAudio() {
  if (!isNativePlaying || isNativePaused) return false;
  isNativePaused = true;
  serverEvents.emit('audio_cmd', { cmd: 'pause' });
  setStatus('paused', 'Paused', 'Paused');
  return true;
}

function resumeNativeAudio() {
  if (!isNativePlaying || !isNativePaused) return false;
  isNativePaused = false;
  serverEvents.emit('audio_cmd', { cmd: 'resume' });
  setStatus('speaking', 'Speaking answer...', 'Speaking');
  return true;
}

function setNativeSpeedRatio(ratio, persist = false) {
  currentSpeedRatio = Math.max(0.65, Math.min(2.0, Number(ratio) || 1.0));
  if (persist) {
    const next = saveConfig({ speechSpeed: currentSpeedRatio });
    broadcast({ type: 'config_updated', config: toPublicConfig(next) });
  }
  serverEvents.emit('audio_cmd', { cmd: 'rate', rate: currentSpeedRatio });
  setStatus(
    isNativePaused ? 'paused' : (isNativePlaying ? 'speaking' : 'idle'),
    isNativePaused ? 'Paused' : (isNativePlaying ? 'Speaking answer...' : 'Ready'),
    isNativePaused ? 'Paused' : (isNativePlaying ? 'Speaking' : 'Ready')
  );
  return true;
}

function notifyAudioQueueEnded(token) {
  const resFn = nativeDoneResolvers.get(token);
  if (resFn) {
    nativeDoneResolvers.delete(token);
    resFn(true);
  }
}

function startHotkeyListener() {
  if (hotkeyProc) return;
  const cfg = loadConfig();
  if (!cfg.hotkeyEnabled) {
    hotkeyStatus = 'disabled';
    broadcast({ type: 'hotkey_status', status: hotkeyStatus });
    return;
  }

  hotkeyStatus = 'starting';
  broadcast({ type: 'hotkey_status', status: hotkeyStatus });

  const mode = ['left', 'right', 'any'].includes(cfg.hotkeyMode) ? cfg.hotkeyMode : 'left';
  hotkeyProc = spawn(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', HOTKEY_SCRIPT, '-Mode', mode],
    { windowsHide: true }
  );

  let buffer = '';
  hotkeyProc.stdout.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const line of lines) {
      const msg = line.trim();
      if (msg === 'LISTENING') {
        hotkeyStatus = 'listening';
        writeLog('Hotkey listener active (mode=' + mode + ')');
        playBeep(660, 60);
        broadcast({ type: 'hotkey_status', status: hotkeyStatus });
      } else if (msg === 'DOUBLE_LSHIFT' || msg === 'DOUBLE_RSHIFT') {
        writeLog('Quick Search hotkey triggered: ' + msg);
        playBeep(880, 65);
        serverEvents.emit('circle_search');
      }
    }
  });

  hotkeyProc.stderr.on('data', (chunk) => {
    const errText = chunk.toString().trim();
    if (errText) console.error('[hotkey stderr]', errText);
  });

  hotkeyProc.on('exit', () => {
    hotkeyProc = null;
    const latestCfg = loadConfig();
    if (latestCfg.hotkeyEnabled) {
      hotkeyStatus = 'restarting';
      broadcast({ type: 'hotkey_status', status: hotkeyStatus });
      setTimeout(startHotkeyListener, 1500);
    } else {
      hotkeyStatus = 'disabled';
      broadcast({ type: 'hotkey_status', status: hotkeyStatus });
    }
  });
}

function stopHotkeyListener() {
  if (hotkeyProc) {
    try { hotkeyProc.kill(); } catch (_) {}
    hotkeyProc = null;
  }
  hotkeyStatus = 'disabled';
  broadcast({ type: 'hotkey_status', status: hotkeyStatus });
}

// --- API Routes ---

app.get('/api/config', (req, res) => {
  const cfg = loadConfig();
  res.json({
    config: toPublicConfig(cfg),
    voices: INDIAN_VOICES,
    hotkeyStatus,
    autostartEnabled: fs.existsSync(STARTUP_SHORTCUT_PATH)
  });
});

app.post('/api/config', (req, res) => {
  const prev = loadConfig();
  const next = saveConfig(req.body || {});
  if (prev.hotkeyEnabled !== next.hotkeyEnabled || prev.hotkeyMode !== next.hotkeyMode) {
    stopHotkeyListener();
    if (next.hotkeyEnabled) startHotkeyListener();
  }
  if (req.body?.speechSpeed !== undefined) {
    setNativeSpeedRatio(next.speechSpeed, false);
  }
  const pub = toPublicConfig(next);
  serverEvents.emit('config', pub);
  res.json({ config: pub, hotkeyStatus });
});

app.post('/api/config/test', async (req, res) => {
  try {
    const cfg = loadConfig();
    const apiKey = req.body?.apiKey && req.body.apiKey !== '__KEEP__' ? req.body.apiKey : cfg.apiKey;
    const model = req.body?.model || cfg.model;
    const reply = await testApiKey(apiKey, model);
    res.json({ ok: true, reply });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/voice/preview', async (req, res) => {
  try {
    const cfg = loadConfig();
    const language = req.body?.language || cfg.language;
    const voiceGender = req.body?.voiceGender || cfg.voiceGender;
    const voice = req.body?.voice || resolveVoice({ language, voiceGender });
    const speed = req.body?.speechSpeed !== undefined ? req.body.speechSpeed : cfg.speechSpeed;
    const rate = speedToRate(speed);

    let sample;
    if (language === 'hi-IN') {
      sample = voiceGender === 'male'
        ? 'नमस्ते! मैं मधुर हूँ। मैं आपके सवालों का जवाब आसान हिंदी में दूँगा।'
        : 'नमस्ते! मैं स्वरा हूँ। मैं आपके सवालों का जवाब आसान हिंदी में दूँगी।';
    } else if (language === 'hinglish') {
      sample = voiceGender === 'male'
        ? 'Namaste! Main Prabhat hoon. Screen par kuch bhi select kariye aur main turant simple words mein answer dunga.'
        : 'Namaste! Main Neerja hoon. Screen par kuch bhi select kariye aur main turant simple words mein answer dungi.';
    } else {
      sample = voiceGender === 'male'
        ? 'Namaste! I am Prabhat. Select anything on your screen for an instant answer.'
        : 'Namaste! I am Neerja. Select anything on your screen for an instant answer.';
    }

    const audio = await synthesizeToFile(sample, { voice, rate });
    res.json({ ok: true, audioUrl: audio.url });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/autostart', (req, res) => {
  const enable = Boolean(req.body?.enabled);
  if (enable) {
    const script = path.join(__dirname, 'install-autostart.ps1');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script],
      { windowsHide: true },
      (err) => {
        if (err) return res.status(500).json({ ok: false, error: err.message });
        res.json({ ok: true, autostartEnabled: true });
      }
    );
  } else {
    try {
      if (fs.existsSync(STARTUP_SHORTCUT_PATH)) fs.unlinkSync(STARTUP_SHORTCUT_PATH);
      res.json({ ok: true, autostartEnabled: false });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  }
});

app.post('/api/audio/stop', (req, res) => {
  stopNativeAudio();
  res.json({ ok: true });
});

app.post('/api/audio/pause', (req, res) => {
  res.json({ ok: pauseNativeAudio(), isPaused: isNativePaused });
});

app.post('/api/audio/resume', (req, res) => {
  res.json({ ok: resumeNativeAudio(), isPaused: isNativePaused });
});

app.post('/api/audio/rate', (req, res) => {
  const rate = Number(req.body?.rate) || 1;
  res.json({ ok: setNativeSpeedRatio(rate) });
});

app.post('/api/circle/open', (req, res) => {
  serverEvents.emit('circle_search', { fromUi: true });
  res.json({ ok: true });
});

app.post('/api/circle/close', (req, res) => {
  const stopAudio = req.body?.stopAudio !== false;
  if (stopAudio) stopNativeAudio();
  serverEvents.emit('circle_close');
  res.json({ ok: true });
});

function sendSseEvent(res, event, data) {
  if (res.writableEnded) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

app.post('/api/circle/analyze', async (req, res) => {
  const body = req.body || {};
  const action = String(body.action || 'answer');
  const customQuestion = String(body.customQuestion || '').trim();
  const previousContext = String(body.previousContext || '').trim();
  const speak = body.speak !== false;
  const rerunLastCrop = Boolean(body.rerunLastCrop);

  stopNativeAudio();

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const abortCtrl = new AbortController();
  activeCircleAbort = abortCtrl;
  res.on('close', () => {
    if (!res.writableFinished) abortCtrl.abort();
  });

  try {
    const cfg = loadConfig();
    if (!cfg.apiKey) {
      throw new Error('Please add your Gemini API key in Settings first.');
    }

    let imageBase64 = null;
    if (rerunLastCrop && fs.existsSync(CIRCLE_CROP_PATH)) {
      imageBase64 = fs.readFileSync(CIRCLE_CROP_PATH).toString('base64');
    } else {
      const normRect = {
        normX: Math.max(0, Math.min(1, Number(body.normX) || 0)),
        normY: Math.max(0, Math.min(1, Number(body.normY) || 0)),
        normW: Math.max(0.02, Math.min(1, Number(body.normW) || 0.3)),
        normH: Math.max(0.02, Math.min(1, Number(body.normH) || 0.2))
      };
      if (electronHooks?.cropCircleJpeg) {
        imageBase64 = await electronHooks.cropCircleJpeg(normRect, CIRCLE_CROP_PATH);
      }
    }

    if (!imageBase64) {
      throw new Error('Could not crop the selected screen region.');
    }
    if (abortCtrl.signal.aborted) return;

    currentSpeedRatio = cfg.speechSpeed || 1.05;
    const effectiveLang = action === 'translate' ? 'hi-IN' : cfg.language;
    const voice = resolveVoice({ language: effectiveLang, voiceGender: cfg.voiceGender });
    const useAudioQueue = Boolean(speak && process.env.SUNOO_EMBEDDED === '1');

    let playTok = 0;
    let endWait = null;
    let startedAudio = false;
    let chunkCounter = 0;
    let firstAudioUrl = '';
    let synthChain = Promise.resolve();

    if (useAudioQueue) {
      nativePlayToken++;
      playTok = nativePlayToken;
      isNativePlaying = true;
      isNativePaused = false;
      endWait = new Promise((resolve) => {
        nativeDoneResolvers.set(playTok, resolve);
      });
    }

    const enqueueSentence = (sentence) => {
      if (!useAudioQueue) return;
      const cleaned = cleanTextForSpeech(sentence);
      if (!cleaned) return;
      const parts = splitForTts(cleaned, 700, chunkCounter === 0 ? 220 : 700);
      for (const part of parts) {
        const idx = chunkCounter++;
        synthChain = synthChain.then(async () => {
          if (playTok !== nativePlayToken || abortCtrl.signal.aborted) return;
          const audio = await synthesizeToFile(part, { voice, rate: '+0%' }).catch(() => null);
          if (playTok !== nativePlayToken || abortCtrl.signal.aborted || !audio) return;
          if (!startedAudio) {
            startedAudio = true;
            firstAudioUrl = audio.url;
            setStatus('speaking', 'Speaking answer...', 'Speaking');
            serverEvents.emit('audio_cmd', {
              cmd: 'start',
              token: playTok,
              totalExpected: null,
              speedRatio: currentSpeedRatio,
              firstItem: { url: audio.url }
            });
          } else {
            serverEvents.emit('audio_cmd', {
              cmd: 'enqueue',
              token: playTok,
              index: idx,
              item: { url: audio.url }
            });
          }
        });
      }
    };

    setStatus('thinking', 'Searching...', 'Searching...');
    const startedAt = Date.now();
    const streamRes = await streamCircleSelection({
      apiKey: cfg.apiKey,
      model: cfg.model,
      imageBase64,
      imageMimeType: 'image/jpeg',
      action,
      customQuestion,
      previousContext,
      language: cfg.language,
      signal: abortCtrl.signal,
      onDelta: (delta) => {
        sendSseEvent(res, 'delta', { delta });
      },
      onSentence: enqueueSentence
    });

    const fullText = streamRes.text;
    if (action === 'solve' && !customQuestion && useAudioQueue) {
      if (streamRes.isCode) {
        enqueueSentence('Here is the solved code, ready to copy.');
      } else if (streamRes.mathAnswer) {
        enqueueSentence(`The answer is ${streamRes.mathAnswer}`);
      } else if (fullText) {
        enqueueSentence(fullText);
      }
    }

    if (activeCircleAbort === abortCtrl) activeCircleAbort = null;

    await synthChain;
    if (useAudioQueue) {
      if (playTok === nativePlayToken && startedAudio) {
        serverEvents.emit('audio_cmd', { cmd: 'seal', token: playTok, totalExpected: chunkCounter });
        endWait.finally(() => {
          nativeDoneResolvers.delete(playTok);
          if (playTok === nativePlayToken) {
            isNativePlaying = false;
            isNativePaused = false;
            setStatus('idle', 'Ready', 'Ready');
          }
        });
      } else {
        nativeDoneResolvers.delete(playTok);
        if (playTok === nativePlayToken) {
          isNativePlaying = false;
          setStatus('idle', 'Ready', 'Ready');
        }
      }
    } else {
      setStatus('idle', 'Answer ready', 'Ready');
    }

    const elapsedMs = Date.now() - startedAt;
    const item = {
      id: `cir-${Date.now()}`,
      source: 'circle',
      title: customQuestion
        ? `Ask: ${customQuestion.slice(0, 42)}${customQuestion.length > 42 ? '...' : ''}`
        : `Search (${action})`,
      subtitle: `${(elapsedMs / 1000).toFixed(1)}s`,
      text: fullText,
      audioUrl: firstAudioUrl,
      createdAt: Date.now()
    };

    broadcast({ type: 'play_item', item, playedNatively: useAudioQueue && startedAudio });
    sendSseEvent(res, 'done', {
      text: fullText,
      copyText: streamRes.copyText,
      isCode: streamRes.isCode,
      mathAnswer: streamRes.mathAnswer,
      action,
      item,
      cropUrl: `/circle-crop.jpg?t=${Date.now()}`
    });
    res.end();
  } catch (err) {
    if (activeCircleAbort === abortCtrl) activeCircleAbort = null;
    if (err?.name === 'AbortError') {
      res.end();
      return;
    }
    setStatus('error', err.message || 'Search failed');
    sendSseEvent(res, 'error', { error: err.message || 'Search failed' });
    res.end();
  }
});

app.post('/api/ask', async (req, res) => {
  try {
    const cfg = loadConfig();
    if (!cfg.apiKey) {
      return res.status(400).json({ error: 'Please add your Gemini API key in Settings first.' });
    }
    const question = String(req.body?.question || '').trim();
    const contextText = String(req.body?.contextText || '');
    if (!question) {
      return res.status(400).json({ error: 'Please enter a question.' });
    }

    setStatus('thinking', 'Answering...');
    const answer = await askFollowUp({
      apiKey: cfg.apiKey,
      model: cfg.model,
      contextText,
      question,
      language: cfg.language
    });

    setStatus('synthesizing', 'Generating voice...');
    const audio = await synthesizeToFile(answer, {
      voice: cfg.voice,
      rate: cfg.speechRate
    });

    const item = {
      id: `ask-${Date.now()}`,
      source: 'question',
      title: `Answer: ${question.slice(0, 48)}${question.length > 48 ? '...' : ''}`,
      subtitle: 'Follow-up answer',
      text: answer,
      audioUrl: audio.url,
      createdAt: Date.now()
    };

    setStatus('idle', 'Answer ready');
    res.json({ ok: true, item });
  } catch (err) {
    setStatus('error', err.message || 'Failed to answer question');
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/shutdown', (req, res) => {
  res.json({ ok: true });
  setTimeout(() => {
    shutdown();
    process.exit(0);
  }, 150);
});

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'hotkey_status', status: hotkeyStatus }));
});

let resolveReady, rejectReady;
const readyPromise = new Promise((res, rej) => {
  resolveReady = res;
  rejectReady = rej;
});

function shutdown() {
  stopNativeAudio();
  stopHotkeyListener();
  try { server.close(); } catch (_) {}
}

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    writeLog('Port 4789 already in use, exiting cleanly.');
    if (process.env.SUNOO_EMBEDDED === '1') {
      resolveReady();
      return;
    }
    process.exit(0);
  }
  writeLog('Server error: ' + err.message);
  rejectReady(err);
  if (process.env.SUNOO_EMBEDDED !== '1') {
    process.exit(1);
  }
});

server.listen(PORT, HOST, () => {
  writeLog(`Server started on http://${HOST}:${PORT}`);
  console.log(`Sunoo Quick Search running at http://${HOST}:${PORT}`);
  startHotkeyListener();
  resolveReady();
});

process.on('SIGINT', () => {
  shutdown();
  process.exit(0);
});
process.on('SIGTERM', () => {
  shutdown();
  process.exit(0);
});

module.exports = {
  readyPromise,
  serverEvents,
  setElectronHooks,
  stopNativeAudio,
  pauseNativeAudio,
  resumeNativeAudio,
  setNativeSpeedRatio,
  notifyAudioQueueEnded,
  shutdown
};
