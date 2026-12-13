const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');
const { resolveVoice } = require('./config');

const AUDIO_DIR = path.join(__dirname, '..', 'temp', 'audio');

const INDIAN_VOICES = [
  { id: 'en-IN-NeerjaNeural', gender: 'Female', lang: 'en-IN', label: 'Neerja (Indian English - Female)' },
  { id: 'en-IN-PrabhatNeural', gender: 'Male', lang: 'en-IN', label: 'Prabhat (Indian English - Male)' },
  { id: 'hi-IN-SwaraNeural', gender: 'Female', lang: 'hi-IN', label: 'Swara (Hindi - Female)' },
  { id: 'hi-IN-MadhurNeural', gender: 'Male', lang: 'hi-IN', label: 'Madhur (Hindi - Male)' }
];

function ensureAudioDir() {
  if (!fs.existsSync(AUDIO_DIR)) {
    fs.mkdirSync(AUDIO_DIR, { recursive: true });
  }
}

function cleanTextForSpeech(text) {
  return String(text || '')
    .replace(/\[LINES:\s*\d+(?:\s*-\s*\d+)?\s*\]/gi, ' ')
    .replace(/```[\s\S]*?```/g, ' code block omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/https?:\/\/\S+/g, 'link')
    .replace(/[_~|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitForTts(text, maxLen = 2400, firstMaxLen = maxLen) {
  if (text.length <= firstMaxLen) return [text];
  const parts = [];
  let remaining = text;
  let limit = firstMaxLen;
  while (remaining.length > limit) {
    let splitIdx = remaining.lastIndexOf('. ', limit);
    if (splitIdx < limit * 0.35) splitIdx = remaining.lastIndexOf('। ', limit);
    if (splitIdx < limit * 0.35) splitIdx = remaining.lastIndexOf('? ', limit);
    if (splitIdx < limit * 0.35) splitIdx = remaining.lastIndexOf('! ', limit);
    if (splitIdx < limit * 0.35) splitIdx = remaining.lastIndexOf(' ', limit);
    if (splitIdx <= 0) splitIdx = limit;
    else splitIdx += 1;
    parts.push(remaining.slice(0, splitIdx).trim());
    remaining = remaining.slice(splitIdx).trim();
    limit = maxLen;
  }
  if (remaining) parts.push(remaining);
  return parts;
}

function parseMetadataChunk(rawText) {
  const timings = [];
  const matches = rawText.match(/\{[\s\S]*?\}(?=\s*\{|\s*$)/g) || [rawText];
  for (const part of matches) {
    try {
      const parsed = JSON.parse(part);
      for (const entry of parsed?.Metadata || []) {
        if (entry?.Type === 'WordBoundary' && entry?.Data) {
          const offsetTicks = Number(entry.Data.Offset) || 0;
          const durTicks = Number(entry.Data.Duration) || 0;
          const word = entry.Data.text?.Text || '';
          timings.push({
            text: word,
            tMs: Math.round(offsetTicks / 10000),
            durationMs: Math.round(durTicks / 10000)
          });
        }
      }
    } catch (_) {}
  }
  return timings;
}

async function synthesizeSegment(text, voice, rate, withTimings = false) {
  const tts = new MsEdgeTTS();
  await tts.setMetadata(
    voice,
    OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3,
    withTimings ? { wordBoundaryEnabled: true } : undefined
  );
  const { audioStream, metadataStream } = tts.toStream(text, { rate: rate || '+0%' });

  return new Promise((resolve, reject) => {
    const chunks = [];
    const metaRaw = [];
    audioStream.on('data', (chunk) => chunks.push(chunk));
    if (metadataStream) {
      metadataStream.on('data', (chunk) => metaRaw.push(chunk.toString('utf8')));
    }
    audioStream.on('end', () => {
      try { tts.close(); } catch (_) {}
      const wordTimings = withTimings && metaRaw.length
        ? parseMetadataChunk(metaRaw.join('\n'))
        : [];
      resolve({ buffer: Buffer.concat(chunks), wordTimings });
    });
    audioStream.on('error', (err) => {
      try { tts.close(); } catch (_) {}
      reject(err);
    });
  });
}

async function synthesizeToFile(rawText, { voice = 'en-IN-NeerjaNeural', rate = '+5%', withTimings = false } = {}) {
  ensureAudioDir();
  const cleaned = cleanTextForSpeech(rawText);
  if (!cleaned) {
    throw new Error('Nothing to speak.');
  }
  const validVoice = INDIAN_VOICES.some(v => v.id === voice) ? voice : 'en-IN-NeerjaNeural';
  const segments = splitForTts(cleaned);
  const buffers = [];
  const allTimings = [];

  for (const seg of segments) {
    const { buffer, wordTimings } = await synthesizeSegment(seg, validVoice, rate, withTimings && segments.length === 1);
    buffers.push(buffer);
    if (wordTimings.length) allTimings.push(...wordTimings);
  }

  const fileName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.mp3`;
  const filePath = path.join(AUDIO_DIR, fileName);
  fs.writeFileSync(filePath, Buffer.concat(buffers));
  pruneOldAudioFiles();

  return {
    fileName,
    url: `/audio/${fileName}`,
    cleanedText: cleaned,
    wordTimings: allTimings
  };
}

function parsePodcastTurns(rawText) {
  const lines = String(rawText || '').split(/\r?\n/);
  const turns = [];
  let current = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const m = trimmed.match(/^(?:\*\*)?(NEERJA|SWARA|PRABHAT|MADHUR|HOST\s*1|HOST\s*2)\s*:(?:\*\*)?\s*(.*)$/i);
    if (m) {
      if (current && current.text.trim()) turns.push(current);
      const tag = m[1].toUpperCase();
      const gender = (tag === 'PRABHAT' || tag === 'MADHUR' || tag === 'HOST 2') ? 'male' : 'female';
      const label = gender === 'male' ? 'Prabhat' : 'Neerja';
      current = { gender, label, text: m[2] || '' };
    } else if (current) {
      current.text += ' ' + trimmed;
    } else {
      current = { gender: 'female', label: 'Neerja', text: trimmed };
    }
  }
  if (current && current.text.trim()) turns.push(current);
  return turns
    .map(t => ({ ...t, text: cleanTextForSpeech(t.text) }))
    .filter(t => t.text.length > 0);
}

async function synthesizePodcastToFile(rawText, { language = 'en-IN', rate = '+5%' } = {}) {
  ensureAudioDir();
  const turns = parsePodcastTurns(rawText);
  if (!turns.length) {
    return synthesizeToFile(rawText, { voice: resolveVoice({ language, voiceGender: 'female' }), rate });
  }

  const femaleVoice = resolveVoice({ language, voiceGender: 'female' });
  const maleVoice = resolveVoice({ language, voiceGender: 'male' });

  const buffers = await Promise.all(
    turns.map(async (turn) => {
      const voice = turn.gender === 'male' ? maleVoice : femaleVoice;
      const segs = splitForTts(turn.text, 2000);
      const segBufs = [];
      for (const s of segs) {
        const { buffer } = await synthesizeSegment(s, voice, rate, false);
        segBufs.push(buffer);
      }
      return Buffer.concat(segBufs);
    })
  );

  const fileName = `${Date.now()}-pod-${crypto.randomBytes(4).toString('hex')}.mp3`;
  const filePath = path.join(AUDIO_DIR, fileName);
  fs.writeFileSync(filePath, Buffer.concat(buffers));
  pruneOldAudioFiles();

  return {
    fileName,
    url: `/audio/${fileName}`,
    cleanedText: turns.map(t => `${t.label}: ${t.text}`).join('\n'),
    turns
  };
}

function pruneOldAudioFiles(maxFiles = 90) {
  try {
    ensureAudioDir();
    const files = fs.readdirSync(AUDIO_DIR)
      .filter(f => f.endsWith('.mp3') || f.endsWith('.json'))
      .map(f => ({
        name: f,
        mtime: fs.statSync(path.join(AUDIO_DIR, f)).mtimeMs
      }))
      .sort((a, b) => b.mtime - a.mtime);

    for (const file of files.slice(maxFiles)) {
      fs.unlinkSync(path.join(AUDIO_DIR, file.name));
    }
  } catch (_) {}
}

module.exports = {
  AUDIO_DIR,
  INDIAN_VOICES,
  synthesizeToFile,
  synthesizePodcastToFile,
  parsePodcastTurns,
  cleanTextForSpeech,
  splitForTts
};
