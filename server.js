const fs = require('fs');
const path = require('path');
const http = require('http');
const { EventEmitter } = require('events');
const { spawn, execFile } = require('child_process');
const express = require('express');
const multer = require('multer');
const { WebSocketServer } = require('ws');

const { loadConfig, saveConfig, toPublicConfig, speedToRate, resolveVoice } = require('./services/config');
const {
  AUDIO_DIR,
  INDIAN_VOICES,
  synthesizeToFile,
  synthesizePodcastToFile,
  parsePodcastTurns,
  cleanTextForSpeech,
  splitForTts
} = require('./services/tts');
const { explainScreenImage, streamScreenImage, streamCircleSelection, explainPdfChunk, askFollowUp, testApiKey } = require('./services/gemini');
const { extractPdfPages } = require('./services/pdf');
const { isIgnoredWindowTitle, getContentLines, getMainCropRect, buildVerbatimTimeline, buildAnchoredTimeline, analyzeScreenChange } = require('./services/mouseTimeline');

const PORT = process.env.PORT || 4789;
const HOST = '127.0.0.1';
const TEMP_DIR = path.join(__dirname, 'temp');
const SCREEN_PATH = path.join(TEMP_DIR, 'screen.png');
const CROPPED_SCREEN_PATH = path.join(TEMP_DIR, 'screen-cropped.jpg');
const CIRCLE_SCREEN_PATH = path.join(TEMP_DIR, 'circle-screen.jpg');
const CIRCLE_CROP_PATH = path.join(TEMP_DIR, 'circle-crop.jpg');
const HOTKEY_SCRIPT = path.join(__dirname, 'scripts', 'hotkey.ps1');
const CAPTURE_SCRIPT = path.join(__dirname, 'scripts', 'capture.ps1');
const CROP_SCRIPT = path.join(__dirname, 'scripts', 'crop.ps1');
const OCR_SCRIPT = path.join(__dirname, 'scripts', 'ocr.ps1');
const SCROLL_SCRIPT = path.join(__dirname, 'scripts', 'scroll-down.ps1');
const PLAY_AUDIO_SCRIPT = path.join(__dirname, 'scripts', 'play-audio.ps1');
const TRAY_SCRIPT = path.join(__dirname, 'scripts', 'tray.ps1');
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
    const line = `[${new Date().toISOString()}] ${msg}\n`;
    fs.appendFileSync(LOG_PATH, line, 'utf8');
  } catch (_) {}
}

const serverEvents = new EventEmitter();

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use('/audio', express.static(AUDIO_DIR));
app.get('/icon.png', (req, res) => {
  res.sendFile(path.join(__dirname, 'assets', 'sunoo.png'));
});
app.get('/circle-screen.jpg', (req, res) => {
  if (!fs.existsSync(CIRCLE_SCREEN_PATH)) return res.status(404).end();
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(CIRCLE_SCREEN_PATH);
});
app.get('/circle-crop.jpg', (req, res) => {
  if (!fs.existsSync(CIRCLE_CROP_PATH)) return res.status(404).end();
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(CIRCLE_CROP_PATH);
});
app.use(express.static(path.join(__dirname, 'public')));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 80 * 1024 * 1024 }
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

let hotkeyProc = null;
let trayProc = null;
let nativeAudioProc = null;
let nativePlayToken = 0;
let nativeDoneResolvers = new Map();
let isNativePlaying = false;
let isNativePaused = false;
let userScrolledDuringClip = false;
let currentSpeedRatio = loadConfig().speechSpeed || 1.05;
let screenTriggerToken = 0;
let activeStreamAbort = null;
let activeCircleAbort = null;
let electronHooks = null;
let lastHotkeyFg = null;

function setElectronHooks(hooks) {
  electronHooks = hooks;
}
let hotkeyStatus = 'stopped';
let isCapturingScreen = false;
let lastScreenCommand = '';
let currentPdf = null;
let activeJob = null;

function broadcast(payload) {
  const raw = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === 1) {
      client.send(raw);
    }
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

function emitHighlight(rect) {
  serverEvents.emit('highlight', rect);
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
  screenTriggerToken++;
  if (activeStreamAbort) {
    try { activeStreamAbort.abort(); } catch (_) {}
    activeStreamAbort = null;
  }
  if (activeCircleAbort) {
    try { activeCircleAbort.abort(); } catch (_) {}
    activeCircleAbort = null;
  }
  const wasActive = isNativePlaying || Boolean(nativeAudioProc) || isCapturingScreen;
  isNativePlaying = false;
  isNativePaused = false;
  isCapturingScreen = false;
  for (const [, resFn] of nativeDoneResolvers) {
    try { resFn(false); } catch (_) {}
  }
  nativeDoneResolvers.clear();
  if (process.env.SUNOO_EMBEDDED === '1') {
    serverEvents.emit('audio_cmd', { cmd: 'stop' });
  }
  if (nativeAudioProc) {
    try {
      nativeAudioProc.kill();
    } catch (_) {}
    nativeAudioProc = null;
  }
  emitHighlight({ visible: false });
  broadcast({ type: 'force_stop' });
  if (wasActive) {
    setStatus('idle', 'Stopped', 'Stopped');
    writeLog('Playback/capture stopped');
  }
  return wasActive;
}

function pauseNativeAudio() {
  if (!isNativePlaying || isNativePaused) return false;
  isNativePaused = true;
  if (process.env.SUNOO_EMBEDDED === '1') {
    serverEvents.emit('audio_cmd', { cmd: 'pause' });
  } else if (nativeAudioProc) {
    try { nativeAudioProc.stdin.write('PAUSE\n'); } catch (_) {}
  }
  setStatus('paused', 'Paused', 'Paused');
  return true;
}

function resumeNativeAudio() {
  if (!isNativePlaying || !isNativePaused) return false;
  isNativePaused = false;
  if (process.env.SUNOO_EMBEDDED === '1') {
    serverEvents.emit('audio_cmd', { cmd: 'resume' });
  } else if (nativeAudioProc) {
    try { nativeAudioProc.stdin.write('RESUME\n'); } catch (_) {}
  }
  setStatus('speaking', 'Speaking on PC...', 'Speaking');
  return true;
}

function setNativeSpeedRatio(ratio, persist = false) {
  currentSpeedRatio = Math.max(0.65, Math.min(2.0, Number(ratio) || 1.0));
  if (persist) {
    const next = saveConfig({ speechSpeed: currentSpeedRatio });
    const pub = toPublicConfig(next);
    broadcast({ type: 'config_updated', config: pub });
  }
  if (process.env.SUNOO_EMBEDDED === '1') {
    serverEvents.emit('audio_cmd', { cmd: 'rate', rate: currentSpeedRatio });
    setStatus(isNativePaused ? 'paused' : (isNativePlaying ? 'speaking' : 'idle'), isNativePaused ? 'Paused' : (isNativePlaying ? 'Speaking on PC...' : 'Ready'), isNativePaused ? 'Paused' : (isNativePlaying ? 'Speaking' : 'Ready'));
    return true;
  }
  if (!nativeAudioProc) return false;
  try {
    nativeAudioProc.stdin.write(`RATE:${currentSpeedRatio}\n`);
    return true;
  } catch (_) {
    return false;
  }
}

function notifyAudioQueueEnded(token) {
  const resFn = nativeDoneResolvers.get(token);
  if (resFn) {
    nativeDoneResolvers.delete(token);
    resFn(true);
  }
}

function playSingleMp3Promise(mp3FileName, timelineEvents = [], { moveStyle = 'smooth', moveMouse = true, emitRect = true } = {}) {
  return new Promise((resolve) => {
    const fullPath = path.join(AUDIO_DIR, mp3FileName);
    const args = [
      '-NoProfile', '-Sta', '-ExecutionPolicy', 'Bypass',
      '-File', PLAY_AUDIO_SCRIPT,
      '-AudioPath', fullPath,
      '-MoveMouse', moveMouse ? '1' : '0',
      '-EmitRect', emitRect ? '1' : '0'
    ];

    if (Array.isArray(timelineEvents) && timelineEvents.length > 0) {
      const timelinePath = path.join(AUDIO_DIR, `${mp3FileName}.json`);
      fs.writeFileSync(timelinePath, JSON.stringify(timelineEvents), 'utf8');
      args.push('-TimelinePath', timelinePath, '-MoveStyle', moveStyle === 'snap' ? 'snap' : 'smooth');
    }

    const proc = spawn('powershell.exe', args, { windowsHide: true });
    nativeAudioProc = proc;

    let outBuf = '';
    proc.stdout.on('data', (chunk) => {
      outBuf += chunk.toString();
      const lines = outBuf.split(/\r?\n/);
      outBuf = lines.pop() || '';
      for (const line of lines) {
        const t = line.trim();
        if (t.startsWith('RECT:')) {
          const parts = t.slice(5).split(',').map(Number);
          if (parts.length === 4 && parts.every(Number.isFinite)) {
            emitHighlight({ visible: true, x: parts[0], y: parts[1], w: parts[2], h: parts[3] });
          }
        }
      }
    });

    proc.on('exit', () => {
      if (nativeAudioProc === proc) nativeAudioProc = null;
      resolve();
    });
    proc.on('error', () => {
      if (nativeAudioProc === proc) nativeAudioProc = null;
      resolve();
    });
  });
}

function expandBlocksForFastStart(blocks, { podcastMode = false, language = 'en-IN', defaultGender = 'female' } = {}) {
  const expanded = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (podcastMode) {
      const turns = parsePodcastTurns(b.text);
      const totalTurns = Math.max(1, turns.length);
      const span = Math.max(0, b.endLine - b.startLine);
      for (let ti = 0; ti < turns.length; ti++) {
        const turn = turns[ti];
        const segs = splitForTts(turn.text, 750, expanded.length === 0 ? 220 : 750);
        const subStart = b.startLine + Math.floor((ti / totalTurns) * span);
        const subEnd = b.startLine + Math.max(subStart - b.startLine, Math.ceil(((ti + 1) / totalTurns) * span));
        for (const s of segs) {
          expanded.push({
            startLine: subStart,
            endLine: subEnd,
            text: s,
            voice: resolveVoice({ language, voiceGender: turn.gender })
          });
        }
      }
    } else {
      const cleaned = cleanTextForSpeech(b.text);
      if (!cleaned) continue;
      const maxFirst = expanded.length === 0 ? 240 : 850;
      const parts = splitForTts(cleaned, 850, maxFirst);
      const voice = resolveVoice({ language, voiceGender: defaultGender });
      const span = Math.max(0, b.endLine - b.startLine);
      for (let pi = 0; pi < parts.length; pi++) {
        const subStart = b.startLine + Math.floor((pi / parts.length) * span);
        const subEnd = b.startLine + Math.max(subStart - b.startLine, Math.ceil(((pi + 1) / parts.length) * span));
        expanded.push({
          startLine: subStart,
          endLine: subEnd,
          text: parts[pi],
          voice
        });
      }
    }
  }
  return expanded;
}

async function synthesizeBlockWithTimeline(block, { rate, ocrData, trackVisuals, mouseGranularity, isVerbatim }) {
  const wantTimings = Boolean(trackVisuals && ocrData);
  const audio = await synthesizeToFile(block.text, {
    voice: block.voice,
    rate,
    withTimings: wantTimings
  });

  let timeline = [];
  if (wantTimings && audio.wordTimings.length > 0) {
    timeline = isVerbatim
      ? buildVerbatimTimeline({
          wordTimings: audio.wordTimings,
          ocrData,
          granularity: mouseGranularity
        })
      : buildAnchoredTimeline({
          spokenText: block.text,
          wordTimings: audio.wordTimings,
          startLine: block.startLine,
          endLine: block.endLine,
          ocrData,
          granularity: mouseGranularity
        });
  }

  return { audio, timeline };
}

async function playBlocksStreamingNatively(blocks, {
  language = 'en-IN',
  voiceGender = 'female',
  podcastMode = false,
  rate = '+5%',
  ocrData = null,
  mouseFollow = true,
  highlightOverlay = true,
  mouseGranularity = 'word',
  mouseStyle = 'smooth',
  isVerbatim = false
}) {
  nativePlayToken++;
  const token = nativePlayToken;
  isNativePlaying = true;
  isNativePaused = false;

  const trackVisuals = Boolean(mouseFollow || highlightOverlay);
  const preparedBlocks = expandBlocksForFastStart(blocks, {
    podcastMode,
    language,
    defaultGender: voiceGender
  });

  if (!preparedBlocks.length) {
    isNativePlaying = false;
    return { firstAudio: null, donePromise: Promise.resolve(false) };
  }

  const first = await synthesizeBlockWithTimeline(preparedBlocks[0], {
    rate,
    ocrData,
    trackVisuals,
    mouseGranularity,
    isVerbatim
  });

  if (token !== nativePlayToken) {
    isNativePlaying = false;
    return { firstAudio: first.audio, donePromise: Promise.resolve(false) };
  }

  writeLog(`First speech chunk ready (${first.audio.fileName}, ${preparedBlocks.length} chunks, ${first.timeline.length} points, podcast=${podcastMode})`);
  setStatus('speaking', podcastMode ? 'Podcast playing...' : 'Speaking on PC...');

  const useElectronAudio = process.env.SUNOO_EMBEDDED === '1';

  const donePromise = (async () => {
    let completedNormally = false;
    try {
      const restPromises = preparedBlocks.slice(1).map(b =>
        synthesizeBlockWithTimeline(b, {
          rate,
          ocrData,
          trackVisuals,
          mouseGranularity,
          isVerbatim
        }).catch(() => null)
      );

      if (useElectronAudio) {
        const endWait = new Promise((resolve) => {
          nativeDoneResolvers.set(token, resolve);
        });

        serverEvents.emit('audio_cmd', {
          cmd: 'start',
          token,
          totalExpected: preparedBlocks.length,
          moveMouse: Boolean(mouseFollow),
          showHighlight: Boolean(highlightOverlay),
          speedRatio: currentSpeedRatio,
          firstItem: { url: first.audio.url, timeline: first.timeline }
        });

        for (let i = 0; i < restPromises.length; i++) {
          if (token !== nativePlayToken) break;
          const nextItem = await restPromises[i];
          if (token !== nativePlayToken) break;
          serverEvents.emit('audio_cmd', {
            cmd: 'enqueue',
            token,
            index: i + 1,
            item: nextItem ? { url: nextItem.audio.url, timeline: nextItem.timeline } : null
          });
        }

        completedNormally = await endWait;
      } else {
        await playSingleMp3Promise(first.audio.fileName, first.timeline, {
          moveStyle: mouseStyle,
          moveMouse: Boolean(mouseFollow),
          emitRect: Boolean(highlightOverlay)
        });

        for (const p of restPromises) {
          if (token !== nativePlayToken) break;
          const nextItem = await p;
          if (!nextItem || token !== nativePlayToken) break;
          await playSingleMp3Promise(nextItem.audio.fileName, nextItem.timeline, {
            moveStyle: mouseStyle,
            moveMouse: Boolean(mouseFollow),
            emitRect: Boolean(highlightOverlay)
          });
        }

        if (token === nativePlayToken) {
          completedNormally = true;
        }
      }
    } catch (err) {
      writeLog('Native playback queue error: ' + err.message);
    } finally {
      nativeDoneResolvers.delete(token);
      emitHighlight({ visible: false });
      if (token === nativePlayToken) {
        isNativePlaying = false;
        isNativePaused = false;
        setStatus('idle', 'Ready');
      }
    }
    return completedNormally;
  })();

  return { firstAudio: first.audio, donePromise };
}

function startHotkeyListener() {
  if (hotkeyProc) return;
  const cfg = loadConfig();
  const circleEnabled = cfg.circleLeftShift !== false;
  if (!cfg.hotkeyEnabled && !circleEnabled) {
    hotkeyStatus = 'disabled';
    broadcast({ type: 'hotkey_status', status: hotkeyStatus });
    return;
  }

  hotkeyStatus = 'starting';
  broadcast({ type: 'hotkey_status', status: hotkeyStatus });

  const mode = circleEnabled ? 'any' : (['right', 'left'].includes(cfg.hotkeyMode) ? cfg.hotkeyMode : 'any');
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
        writeLog('Hotkey listener active (mode=' + mode + ', circleLeftShift=' + circleEnabled + ')');
        playBeep(660, 60);
        broadcast({ type: 'hotkey_status', status: hotkeyStatus });
      } else if (msg === 'SINGLE_SHIFT') {
        writeLog('Single shift tap detected');
      } else if (msg.startsWith('FG:')) {
        try {
          lastHotkeyFg = JSON.parse(msg.slice(3));
        } catch (_) {
          lastHotkeyFg = null;
        }
      } else if (msg === 'USER_SCROLLED') {
        if (isNativePlaying) {
          userScrolledDuringClip = true;
          emitHighlight({ visible: false });
          if (process.env.SUNOO_EMBEDDED === '1') {
            serverEvents.emit('audio_cmd', { cmd: 'pause_visuals' });
          }
        }
      } else if (msg === 'DOUBLE_LSHIFT' && loadConfig().circleLeftShift !== false) {
        writeLog('Circle-to-Search hotkey triggered (Left Shift x 2)');
        playBeep(880, 65);
        serverEvents.emit('circle_search');
      } else if (msg === 'DOUBLE_SHIFT' || msg === 'DOUBLE_RSHIFT' || msg === 'DOUBLE_LSHIFT') {
        const latestCfg = loadConfig();
        if (!latestCfg.hotkeyEnabled) continue;
        if (msg === 'DOUBLE_LSHIFT' && latestCfg.hotkeyMode === 'right') continue;
        if (msg === 'DOUBLE_RSHIFT' && latestCfg.hotkeyMode === 'left') continue;
        writeLog('Hotkey triggered: ' + msg);
        if (isNativePlaying || nativeAudioProc || isCapturingScreen) {
          stopNativeAudio();
          playBeep(440, 90);
          continue;
        }
        playBeep(784, 75);
        handleScreenTrigger(lastScreenCommand, { playNatively: true }).catch((err) => {
          console.error('Screen trigger error:', err);
          writeLog('Screen trigger error: ' + (err.message || err));
          playBeep(300, 180);
          setStatus('error', err.message || 'Screen capture failed');
        });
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
    if (latestCfg.hotkeyEnabled || latestCfg.circleLeftShift !== false) {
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
    try {
      hotkeyProc.kill();
    } catch (_) {}
    hotkeyProc = null;
  }
  hotkeyStatus = 'disabled';
  broadcast({ type: 'hotkey_status', status: hotkeyStatus });
}

async function captureScreenPng(reuseKnownFg = null) {
  if (electronHooks?.captureScreen) {
    try {
      const fast = await electronHooks.captureScreen(SCREEN_PATH);
      if (fast) {
        const fgWin = lastHotkeyFg || reuseKnownFg || {
          width: fast.width,
          height: fast.height,
          fgX: 0,
          fgY: 0,
          fgW: fast.width,
          fgH: fast.height,
          fgHwnd: 0,
          fgTitle: ''
        };
        lastHotkeyFg = null;
        return {
          base64: fast.base64,
          resolution: `${fast.width}x${fast.height}`,
          fgWin
        };
      }
    } catch (_) {}
  }

  lastHotkeyFg = null;
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', CAPTURE_SCRIPT, '-OutPath', SCREEN_PATH],
      { windowsHide: true, timeout: 10000 },
      (err, stdout, stderr) => {
        if (err) {
          return reject(new Error(stderr?.trim() || err.message || 'Screen capture failed'));
        }
        if (!fs.existsSync(SCREEN_PATH)) {
          return reject(new Error('Screenshot file was not created.'));
        }
        let fgWin = null;
        try {
          fgWin = JSON.parse((stdout || '').trim());
        } catch (_) {}
        const buf = fs.readFileSync(SCREEN_PATH);
        resolve({
          base64: buf.toString('base64'),
          resolution: fgWin ? `${fgWin.width}x${fgWin.height}` : (stdout || '').trim(),
          fgWin
        });
      }
    );
  });
}

function cropScreenPng(rect) {
  if (electronHooks?.cropJpegBase64 && rect && rect.w >= 60 && rect.h >= 60) {
    try {
      const fastJpg = electronHooks.cropJpegBase64(rect);
      if (fastJpg) return Promise.resolve(fastJpg);
    } catch (_) {}
  }
  return new Promise((resolve) => {
    if (!rect || rect.w < 60 || rect.h < 60) {
      return resolve(null);
    }
    execFile(
      'powershell.exe',
      [
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', CROP_SCRIPT,
        '-InPath', SCREEN_PATH,
        '-OutPath', CROPPED_SCREEN_PATH,
        '-X', String(rect.x),
        '-Y', String(rect.y),
        '-W', String(rect.w),
        '-H', String(rect.h)
      ],
      { windowsHide: true, timeout: 6000 },
      (err) => {
        if (err || !fs.existsSync(CROPPED_SCREEN_PATH)) return resolve(null);
        try {
          resolve(fs.readFileSync(CROPPED_SCREEN_PATH).toString('base64'));
        } catch (_) {
          resolve(null);
        }
      }
    );
  });
}

function extractScreenOcr(imagePath) {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', OCR_SCRIPT, '-ImagePath', imagePath],
      { encoding: 'utf8', windowsHide: true, timeout: 10000, maxBuffer: 6 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err || !stdout) {
          writeLog(`OCR exec error: ${err ? err.message : 'empty stdout'} ${stderr || ''}`);
          return resolve(null);
        }
        try {
          const safe = stdout.replace(/[\x00-\x1F\x7F]/g, ' ').trim();
          resolve(JSON.parse(safe));
        } catch (parseErr) {
          writeLog(`OCR JSON parse error: ${parseErr.message}`);
          resolve(null);
        }
      }
    );
  });
}

function scrollScreenDown(x = -1, y = -1, notches = 7, hwnd = 0) {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SCROLL_SCRIPT,
        '-X', String(x),
        '-Y', String(y),
        '-Notches', String(notches),
        '-Hwnd', String(hwnd || 0)
      ],
      { windowsHide: true, timeout: 6000 },
      () => resolve()
    );
  });
}

function getMedianScrollPoint(lines, ocrData) {
  if (!lines || !lines.length) {
    return {
      x: Math.round((ocrData?.width || 1920) / 2),
      y: Math.round((ocrData?.height || 1080) / 2)
    };
  }
  const mid = lines[Math.floor(lines.length / 2)];
  return {
    x: Math.round((mid.startX + mid.endX) / 2),
    y: Math.round(mid.y)
  };
}

async function handleScreenTrigger(customCommand = '', { playNatively = false } = {}) {
  if (isCapturingScreen) return null;
  isCapturingScreen = true;
  const myToken = ++screenTriggerToken;
  if (activeJob) {
    activeJob.cancelled = true;
    activeJob = null;
  }

  let firstItem = null;
  let prevContentLines = [];
  let prevSpokenSummary = '';
  let origFgWin = null;
  let preCaptured = null;

  try {
    const maxScreens = playNatively ? 40 : 1;

    for (let screenIdx = 0; screenIdx < maxScreens; screenIdx++) {
      if (myToken !== screenTriggerToken) break;
      const startedAt = Date.now();
      const cfg = loadConfig();
      if (!cfg.apiKey && cfg.style !== 'verbatim') {
        throw new Error('Please add your Gemini API key in Settings first.');
      }

      userScrolledDuringClip = false;

      let cap, ocrData, allContentLines, linesToRead;
      if (preCaptured) {
        cap = preCaptured.cap;
        ocrData = preCaptured.ocrData;
        allContentLines = preCaptured.allContentLines;
        linesToRead = preCaptured.linesToRead;
        preCaptured = null;
      } else {
        setStatus('capturing', screenIdx === 0 ? 'Capturing screen...' : 'Reading next lines...', screenIdx === 0 ? 'Capturing...' : 'Next page...');
        writeLog(screenIdx === 0 ? 'Capturing screen...' : `Capturing scrolled screen #${screenIdx + 1}...`);
        cap = await captureScreenPng(origFgWin);
        if (myToken !== screenTriggerToken) break;

        if (screenIdx === 0 && cap.fgWin && !isIgnoredWindowTitle(cap.fgWin.fgTitle)) {
          origFgWin = cap.fgWin;
        }

        ocrData = await extractScreenOcr(SCREEN_PATH);
        if (myToken !== screenTriggerToken) break;
        const targetWin = origFgWin || cap.fgWin;
        allContentLines = getContentLines(ocrData, targetWin);

        if (screenIdx > 0) {
          const diff = analyzeScreenChange(prevContentLines, allContentLines);
          if (!diff.hasMore) {
            writeLog('Reached end of scrollable content. Stopping auto-scroll.');
            playBeep(660, 70);
            setStatus('idle', 'Finished reading');
            break;
          }
          linesToRead = diff.newLines;
        } else {
          linesToRead = allContentLines;
        }
      }

      const { base64, resolution, fgWin } = cap;
      const targetWin = origFgWin || fgWin;
      const cropRect = getMainCropRect(allContentLines, ocrData, targetWin);
      const croppedBase64 = await cropScreenPng(cropRect);
      if (myToken !== screenTriggerToken) break;
      const imageForAi = croppedBase64 || base64;
      const imageMimeType = croppedBase64 ? 'image/jpeg' : 'image/png';
      writeLog(`Main content area: ${cropRect.w}x${cropRect.h} at (${cropRect.x},${cropRect.y}), lines=${allContentLines.length}, readLines=${linesToRead.length}, fg="${targetWin?.fgTitle || ''}"`);

      prevContentLines = allContentLines;
      currentSpeedRatio = cfg.speechSpeed || 1.05;

      let fullText = '';
      let blocks = [];
      let audioUrl = '';
      let donePromise = Promise.resolve(false);
      const isVerbatim = cfg.style === 'verbatim' && !cfg.podcastMode;
      const filteredOcrData = ocrData ? { ...ocrData, lines: allContentLines } : null;
      const useElectronStream = Boolean(playNatively && !isVerbatim && process.env.SUNOO_EMBEDDED === '1');

      if (useElectronStream) {
        if (!cfg.apiKey) {
          throw new Error('Please add your Gemini API key in Settings first.');
        }
        setStatus('thinking', screenIdx === 0 ? 'Understanding main content...' : 'Reading next lines...', 'Thinking...');

        nativePlayToken++;
        const playTok = nativePlayToken;
        isNativePlaying = true;
        isNativePaused = false;
        const trackVisuals = Boolean(cfg.mouseFollow || cfg.highlightOverlay);
        const endWait = new Promise((resolve) => {
          nativeDoneResolvers.set(playTok, resolve);
        });

        let chunkCounter = 0;
        let startedAudio = false;
        let synthChain = Promise.resolve();
        activeStreamAbort = new AbortController();

        const enqueueStreamBlock = (rawBlock) => {
          const expanded = expandBlocksForFastStart([rawBlock], {
            podcastMode: Boolean(cfg.podcastMode),
            language: cfg.language,
            defaultGender: cfg.voiceGender
          });
          for (const sub of expanded) {
            const idx = chunkCounter++;
            synthChain = synthChain.then(async () => {
              if (playTok !== nativePlayToken || myToken !== screenTriggerToken) return;
              const built = await synthesizeBlockWithTimeline(sub, {
                rate: '+0%',
                ocrData: filteredOcrData,
                trackVisuals,
                mouseGranularity: cfg.mouseGranularity || 'word',
                isVerbatim: false
              }).catch(() => null);
              if (playTok !== nativePlayToken || myToken !== screenTriggerToken) return;

              if (!startedAudio && built) {
                startedAudio = true;
                audioUrl = built.audio.url;
                writeLog(`Stream first speech ready (${((Date.now() - startedAt) / 1000).toFixed(2)}s, speed=${currentSpeedRatio}x)`);
                setStatus('speaking', cfg.podcastMode ? 'Podcast playing...' : 'Speaking on PC...', cfg.podcastMode ? 'Podcast' : 'Speaking');
                serverEvents.emit('audio_cmd', {
                  cmd: 'start',
                  token: playTok,
                  totalExpected: null,
                  moveMouse: Boolean(cfg.mouseFollow),
                  showHighlight: Boolean(cfg.highlightOverlay),
                  speedRatio: currentSpeedRatio,
                  firstItem: { url: built.audio.url, timeline: built.timeline }
                });
              } else if (startedAudio) {
                serverEvents.emit('audio_cmd', {
                  cmd: 'enqueue',
                  token: playTok,
                  index: idx,
                  item: built ? { url: built.audio.url, timeline: built.timeline } : null
                });
              }
            });
          }
        };

        const streamRes = await streamScreenImage({
          apiKey: cfg.apiKey,
          model: cfg.model,
          imageBase64: imageForAi,
          imageMimeType,
          style: cfg.style,
          language: cfg.language,
          podcastMode: Boolean(cfg.podcastMode),
          customCommand,
          ocrLines: linesToRead,
          isContinuation: screenIdx > 0,
          previousContext: prevSpokenSummary,
          signal: activeStreamAbort.signal,
          onBlock: enqueueStreamBlock
        });
        activeStreamAbort = null;

        if (myToken !== screenTriggerToken) {
          nativeDoneResolvers.delete(playTok);
          break;
        }

        fullText = streamRes.fullText;
        blocks = streamRes.blocks;
        prevSpokenSummary = fullText;

        await synthChain;
        if (playTok === nativePlayToken && startedAudio) {
          serverEvents.emit('audio_cmd', { cmd: 'seal', token: playTok, totalExpected: chunkCounter });
          donePromise = endWait.finally(() => {
            nativeDoneResolvers.delete(playTok);
            emitHighlight({ visible: false });
            if (playTok === nativePlayToken) {
              isNativePlaying = false;
              isNativePaused = false;
              setStatus('idle', 'Ready', 'Ready');
            }
          });
        } else {
          nativeDoneResolvers.delete(playTok);
          isNativePlaying = false;
          donePromise = Promise.resolve(false);
        }
      } else {
        if (isVerbatim && linesToRead.length > 0) {
          fullText = linesToRead.map(l => l.text).join(' ');
          blocks = [{
            startLine: linesToRead[0].lineNumber,
            endLine: linesToRead[linesToRead.length - 1].lineNumber,
            text: fullText
          }];
        } else {
          if (!cfg.apiKey) {
            throw new Error('Please add your Gemini API key in Settings first.');
          }
          setStatus('thinking', screenIdx === 0 ? 'Understanding main content...' : 'Reading newly scrolled lines...', 'Thinking...');
          const result = await explainScreenImage({
            apiKey: cfg.apiKey,
            model: cfg.model,
            imageBase64: imageForAi,
            imageMimeType,
            style: cfg.style,
            language: cfg.language,
            podcastMode: Boolean(cfg.podcastMode),
            customCommand,
            ocrLines: linesToRead,
            isContinuation: screenIdx > 0,
            previousContext: prevSpokenSummary
          });
          if (myToken !== screenTriggerToken) break;
          fullText = result.fullText;
          blocks = result.blocks;
        }

        prevSpokenSummary = fullText;
        setStatus('synthesizing', 'Generating voice...', 'Preparing...');

        if (playNatively) {
          const synthRate = process.env.SUNOO_EMBEDDED === '1' ? '+0%' : cfg.speechRate;
          const playback = await playBlocksStreamingNatively(blocks, {
            language: cfg.language,
            voiceGender: cfg.voiceGender,
            podcastMode: Boolean(cfg.podcastMode),
            rate: synthRate,
            ocrData: filteredOcrData,
            mouseFollow: Boolean(cfg.mouseFollow),
            highlightOverlay: Boolean(cfg.highlightOverlay),
            mouseGranularity: cfg.mouseGranularity || 'word',
            mouseStyle: cfg.mouseStyle || 'smooth',
            isVerbatim
          });
          if (myToken !== screenTriggerToken) break;
          audioUrl = playback?.firstAudio?.url || '';
          donePromise = playback?.donePromise || Promise.resolve(false);
        } else {
          const audio = cfg.podcastMode
            ? await synthesizePodcastToFile(fullText, { language: cfg.language, rate: cfg.speechRate })
            : await synthesizeToFile(fullText, { voice: cfg.voice, rate: cfg.speechRate });
          audioUrl = audio.url;
        }
      }

      const elapsedMs = Date.now() - startedAt;
      const item = {
        id: `scr-${Date.now()}`,
        source: 'screen',
        title: screenIdx === 0
          ? `Screen Capture (${new Date().toLocaleTimeString()})`
          : `Continued Reading • Part ${screenIdx + 1}`,
        subtitle: `${resolution || 'Screen'} • Ready in ${(elapsedMs / 1000).toFixed(1)}s`,
        text: fullText,
        audioUrl,
        createdAt: Date.now()
      };
      if (!firstItem) firstItem = item;

      if (!playNatively) {
        setStatus('idle', `Ready in ${(elapsedMs / 1000).toFixed(1)}s`);
      }
      broadcast({ type: 'play_item', item, playedNatively: playNatively });

      if (!playNatively || !cfg.autoScrollScreen) {
        break;
      }

      const finishedNaturally = await donePromise;
      if (!finishedNaturally || myToken !== screenTriggerToken) {
        break;
      }

      const latestCfg = loadConfig();
      if (!latestCfg.autoScrollScreen) break;

      // Check current screen BEFORE auto-scrolling so manual user scrolling is respected
      setStatus('capturing', 'Checking next lines...', 'Next page...');
      const checkCap = await captureScreenPng(origFgWin);
      if (myToken !== screenTriggerToken) break;
      const checkOcr = await extractScreenOcr(SCREEN_PATH);
      if (myToken !== screenTriggerToken) break;
      const checkWin = origFgWin || checkCap.fgWin;
      const checkLines = getContentLines(checkOcr, checkWin);
      const checkDiff = analyzeScreenChange(prevContentLines, checkLines);

      if (userScrolledDuringClip || checkDiff.screenChanged) {
        writeLog(`User already scrolled manually (scrolledFlag=${userScrolledDuringClip}, changed=${checkDiff.screenChanged}). Continuing from current view without extra scroll.`);
        if (!checkDiff.hasMore) {
          playBeep(660, 70);
          setStatus('idle', 'Finished reading');
          break;
        }
        preCaptured = {
          cap: checkCap,
          ocrData: checkOcr,
          allContentLines: checkLines,
          linesToRead: checkDiff.newLines
        };
      } else {
        const scrollPt = getMedianScrollPoint(allContentLines, ocrData);
        const targetHwnd = origFgWin?.fgHwnd || 0;
        writeLog(`Auto-scrolling down at (${scrollPt.x}, ${scrollPt.y}) hwnd=${targetHwnd}...`);
        await new Promise(r => setTimeout(r, 300));
        if (myToken !== screenTriggerToken) break;
        await scrollScreenDown(scrollPt.x, scrollPt.y, 7, targetHwnd);
        await new Promise(r => setTimeout(r, 500));
      }
    }

    if (myToken === screenTriggerToken && !isNativePlaying) {
      setStatus('idle', 'Ready');
    }
    return firstItem;
  } catch (err) {
    if (err?.name === 'AbortError' || myToken !== screenTriggerToken) {
      return firstItem;
    }
    setStatus('error', err.message || 'Failed to read screen');
    throw err;
  } finally {
    if (myToken === screenTriggerToken) {
      isCapturingScreen = false;
    }
  }
}

function buildPdfChunks(pages, startPage, pagesPerChunk) {
  const safeStart = Math.max(1, Math.min(startPage || 1, pages.length));
  const step = Math.max(1, Math.min(pagesPerChunk || 2, 5));
  const chunks = [];
  for (let i = safeStart - 1; i < pages.length; i += step) {
    const slice = pages.slice(i, i + step);
    chunks.push({
      index: chunks.length,
      startPage: slice[0].pageNumber,
      endPage: slice[slice.length - 1].pageNumber,
      pages: slice,
      status: 'pending',
      item: null,
      error: null
    });
  }
  return chunks;
}

async function runPdfJobWorker(job) {
  let rollingSummary = '';

  while (!job.cancelled && job.nextToPrepare < job.chunks.length) {
    const aheadCount = job.nextToPrepare - job.activeListenIndex;
    if (aheadCount >= 3) {
      await new Promise(r => setTimeout(r, 350));
      continue;
    }

    const chunk = job.chunks[job.nextToPrepare];
    chunk.status = 'processing';
    if (chunk.index === job.activeListenIndex) {
      setStatus('thinking', `Simplifying Pages ${chunk.startPage}–${chunk.endPage} of ${job.totalPages}...`);
    }

    try {
      const cfg = loadConfig();
      const startedAt = Date.now();
      const usePodcast = job.podcastMode !== undefined ? job.podcastMode : Boolean(cfg.podcastMode);
      const useLang = job.language || cfg.language;

      const { spokenText, rollingSummary: nextSummary } = await explainPdfChunk({
        apiKey: cfg.apiKey,
        model: cfg.model,
        pages: chunk.pages,
        totalPages: job.totalPages,
        previousSummary: rollingSummary,
        style: job.style || cfg.style,
        language: useLang,
        podcastMode: usePodcast,
        customCommand: job.customCommand
      });

      if (job.cancelled) return;
      rollingSummary = nextSummary;

      const audio = usePodcast
        ? await synthesizePodcastToFile(spokenText, { language: useLang, rate: cfg.speechRate })
        : await synthesizeToFile(spokenText, { voice: cfg.voice, rate: cfg.speechRate });

      if (job.cancelled) return;

      const elapsedMs = Date.now() - startedAt;
      const pageLabel = chunk.startPage === chunk.endPage
        ? `Page ${chunk.startPage}`
        : `Pages ${chunk.startPage}–${chunk.endPage}`;

      chunk.status = 'ready';
      chunk.item = {
        id: `${job.id}-c${chunk.index}`,
        source: 'pdf',
        jobId: job.id,
        chunkIndex: chunk.index,
        totalChunks: job.chunks.length,
        startPage: chunk.startPage,
        endPage: chunk.endPage,
        totalPages: job.totalPages,
        title: `${job.fileName} • ${pageLabel} of ${job.totalPages}${usePodcast ? ' (Podcast)' : ''}`,
        subtitle: `Prepared in ${(elapsedMs / 1000).toFixed(1)}s`,
        text: audio.cleanedText || spokenText,
        audioUrl: audio.url
      };

      broadcast({ type: 'pdf_chunk_ready', jobId: job.id, chunkIndex: chunk.index, item: chunk.item });
      if (chunk.index === job.activeListenIndex) {
        setStatus('idle', `Playing ${pageLabel} of ${job.totalPages}`);
      }
      job.nextToPrepare++;
    } catch (err) {
      chunk.status = 'error';
      chunk.error = err.message || 'Failed to prepare chunk';
      broadcast({
        type: 'pdf_chunk_error',
        jobId: job.id,
        chunkIndex: chunk.index,
        error: chunk.error
      });
      setStatus('error', chunk.error);
      break;
    }
  }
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
  if (
    prev.hotkeyEnabled !== next.hotkeyEnabled ||
    prev.hotkeyMode !== next.hotkeyMode ||
    prev.circleLeftShift !== next.circleLeftShift
  ) {
    stopHotkeyListener();
    if (next.hotkeyEnabled || next.circleLeftShift !== false) startHotkeyListener();
  }
  if (req.body?.speechSpeed !== undefined) {
    setNativeSpeedRatio(next.speechSpeed, false);
  }
  const pub = toPublicConfig(next);
  serverEvents.emit('config', pub);
  res.json({
    config: pub,
    hotkeyStatus
  });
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
        ? 'नमस्ते! मैं मधुर हूँ। मैं आपकी स्क्रीन और पीडीएफ को आसान हिंदी में पढ़कर सुनाऊँगा।'
        : 'नमस्ते! मैं स्वरा हूँ। मैं आपकी स्क्रीन और पीडीएफ को आसान हिंदी में पढ़कर सुनाऊँगी।';
    } else if (language === 'hinglish') {
      sample = voiceGender === 'male'
        ? 'Namaste! Main Prabhat hoon. Chaliye aapki screen aur PDFs ko bilkul simple words mein samajhte hain.'
        : 'Namaste! Main Neerja hoon. Chaliye aapki screen aur PDFs ko bilkul simple words mein samajhte hain.';
    } else {
      sample = voiceGender === 'male'
        ? 'Namaste! I am Prabhat. I will explain your screen and PDFs clearly in simple words.'
        : 'Namaste! I am Neerja. I will explain your screen and PDFs clearly in simple words.';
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

app.post('/api/screen/command', (req, res) => {
  lastScreenCommand = String(req.body?.command || '');
  res.json({ ok: true, command: lastScreenCommand });
});

app.post('/api/screen/read', async (req, res) => {
  try {
    const cmd = typeof req.body?.command === 'string' ? req.body.command : lastScreenCommand;
    const playNatively = Boolean(req.body?.playNatively);
    lastScreenCommand = cmd;
    const item = await handleScreenTrigger(cmd, { playNatively });
    if (!item) {
      return res.status(409).json({ error: 'Screen capture already in progress.' });
    }
    res.json({ ok: true, item });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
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

function cropCircleFallback(rect) {
  return new Promise((resolve) => {
    if (!fs.existsSync(CIRCLE_SCREEN_PATH)) return resolve(null);
    execFile(
      'powershell.exe',
      [
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', CROP_SCRIPT,
        '-InPath', CIRCLE_SCREEN_PATH,
        '-OutPath', CIRCLE_CROP_PATH,
        '-X', String(Math.round(rect.x || 0)),
        '-Y', String(Math.round(rect.y || 0)),
        '-W', String(Math.round(rect.w || 0)),
        '-H', String(Math.round(rect.h || 0))
      ],
      { windowsHide: true, timeout: 6000 },
      (err) => {
        if (err || !fs.existsSync(CIRCLE_CROP_PATH)) return resolve(null);
        try {
          resolve(fs.readFileSync(CIRCLE_CROP_PATH).toString('base64'));
        } catch (_) {
          resolve(null);
        }
      }
    );
  });
}

app.post('/api/circle/analyze', async (req, res) => {
  const body = req.body || {};
  const action = String(body.action || 'explain');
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
      } else if (Number.isFinite(body.pxW) && Number.isFinite(body.pxH)) {
        imageBase64 = await cropCircleFallback({
          x: normRect.normX * body.pxW,
          y: normRect.normY * body.pxH,
          w: normRect.normW * body.pxW,
          h: normRect.normH * body.pxH
        });
      }
    }

    if (!imageBase64) {
      throw new Error('Could not crop the circled screen region.');
    }

    const ocrPromise = fs.existsSync(CIRCLE_CROP_PATH)
      ? Promise.race([
          extractScreenOcr(CIRCLE_CROP_PATH),
          new Promise(r => setTimeout(() => r(null), 900))
        ])
      : Promise.resolve(null);

    const ocrData = await ocrPromise;
    if (abortCtrl.signal.aborted) return;
    const ocrText = Array.isArray(ocrData?.lines) ? ocrData.lines.map(l => l.text).join('\n') : '';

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
            setStatus('speaking', 'Speaking Circle answer...', 'Speaking');
            serverEvents.emit('audio_cmd', {
              cmd: 'start',
              token: playTok,
              totalExpected: null,
              moveMouse: false,
              showHighlight: false,
              speedRatio: currentSpeedRatio,
              firstItem: { url: audio.url, timeline: [] }
            });
          } else {
            serverEvents.emit('audio_cmd', {
              cmd: 'enqueue',
              token: playTok,
              index: idx,
              item: { url: audio.url, timeline: [] }
            });
          }
        });
      }
    };

    setStatus('thinking', 'Gemini Circle-to-Search...', 'Searching...');
    const startedAt = Date.now();
    const streamRes = await streamCircleSelection({
      apiKey: cfg.apiKey,
      model: cfg.model,
      imageBase64,
      imageMimeType: 'image/jpeg',
      ocrText,
      action,
      customQuestion,
      previousContext,
      style: cfg.style,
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
      setStatus('idle', 'Circle answer ready', 'Ready');
    }

    const elapsedMs = Date.now() - startedAt;
    const item = {
      id: `cir-${Date.now()}`,
      source: 'screen',
      title: customQuestion
        ? `Circle Ask: ${customQuestion.slice(0, 38)}${customQuestion.length > 38 ? '...' : ''}`
        : `Circle Search (${action})`,
      subtitle: `Circle Selection • ${(elapsedMs / 1000).toFixed(1)}s`,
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
    setStatus('error', err.message || 'Circle search failed');
    sendSseEvent(res, 'error', { error: err.message || 'Circle search failed' });
    res.end();
  }
});

app.post('/api/shutdown', (req, res) => {
  res.json({ ok: true });
  setTimeout(() => {
    shutdown();
    process.exit(0);
  }, 150);
});

app.post('/api/pdf/upload', upload.single('pdf'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No PDF file uploaded.' });
    }
    const { totalPages, pages } = await extractPdfPages(req.file.buffer);
    currentPdf = {
      id: `pdf-${Date.now()}`,
      fileName: req.file.originalname || 'document.pdf',
      totalPages,
      pages
    };
    const lowTextPages = pages.filter(p => p.isLowText).map(p => p.pageNumber);
    res.json({
      ok: true,
      pdf: {
        id: currentPdf.id,
        fileName: currentPdf.fileName,
        totalPages: currentPdf.totalPages,
        lowTextPages
      }
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || 'Failed to parse PDF.' });
  }
});

app.post('/api/pdf/start', (req, res) => {
  if (!currentPdf) {
    return res.status(400).json({ error: 'Please upload a PDF first.' });
  }
  const cfg = loadConfig();
  if (!cfg.apiKey) {
    return res.status(400).json({ error: 'Please add your Gemini API key in Settings first.' });
  }

  if (activeJob) {
    activeJob.cancelled = true;
  }

  const startPage = Number(req.body?.startPage) || 1;
  const pagesPerChunk = Number(req.body?.pagesPerChunk) || cfg.pagesPerChunk || 2;
  const style = req.body?.style || cfg.style;
  const language = req.body?.language || cfg.language;
  const podcastMode = req.body?.podcastMode !== undefined ? Boolean(req.body.podcastMode) : Boolean(cfg.podcastMode);
  const customCommand = String(req.body?.customCommand || '');

  const chunks = buildPdfChunks(currentPdf.pages, startPage, pagesPerChunk);
  activeJob = {
    id: `job-${Date.now()}`,
    fileName: currentPdf.fileName,
    totalPages: currentPdf.totalPages,
    chunks,
    nextToPrepare: 0,
    activeListenIndex: 0,
    style,
    language,
    podcastMode,
    customCommand,
    cancelled: false
  };

  runPdfJobWorker(activeJob);

  res.json({
    ok: true,
    jobId: activeJob.id,
    totalChunks: chunks.length,
    startPage: chunks[0]?.startPage || 1,
    totalPages: currentPdf.totalPages
  });
});

app.post('/api/pdf/progress', (req, res) => {
  const { jobId, chunkIndex } = req.body || {};
  if (activeJob && activeJob.id === jobId && typeof chunkIndex === 'number') {
    activeJob.activeListenIndex = Math.max(0, chunkIndex);
  }
  res.json({ ok: true });
});

app.post('/api/pdf/stop', (req, res) => {
  if (activeJob) {
    activeJob.cancelled = true;
    activeJob = null;
  }
  setStatus('idle', 'Stopped');
  res.json({ ok: true });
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

    setStatus('thinking', 'Answering your question...');
    const answer = await askFollowUp({
      apiKey: cfg.apiKey,
      model: cfg.model,
      contextText,
      question,
      style: cfg.style,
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
      subtitle: 'Follow-up explanation',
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

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'hotkey_status', status: hotkeyStatus }));
});

function startTrayIcon() {
  if (trayProc || process.env.SUNOO_NO_TRAY === '1') return;
  try {
    trayProc = spawn(
      'powershell.exe',
      ['-NoProfile', '-Sta', '-ExecutionPolicy', 'Bypass', '-File', TRAY_SCRIPT, '-ServerPid', String(process.pid), '-AppUrl', `http://${HOST}:${PORT}`],
      { windowsHide: true }
    );
    trayProc.on('exit', () => { trayProc = null; });
    trayProc.on('error', () => { trayProc = null; });
  } catch (_) {}
}

let resolveReady, rejectReady;
const readyPromise = new Promise((res, rej) => {
  resolveReady = res;
  rejectReady = rej;
});

function shutdown() {
  stopNativeAudio();
  stopHotkeyListener();
  if (trayProc) {
    try { trayProc.kill(); } catch (_) {}
    trayProc = null;
  }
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
  console.log(`AI Screen & PDF Explainer running at http://${HOST}:${PORT}`);
  startHotkeyListener();
  startTrayIcon();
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
