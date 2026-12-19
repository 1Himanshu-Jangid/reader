const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');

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

async function synthesizeSegment(text, voice, rate) {
  const tts = new MsEdgeTTS();
  await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
  const { audioStream } = tts.toStream(text, { rate: rate || '+0%' });

  return new Promise((resolve, reject) => {
    const chunks = [];
    audioStream.on('data', (chunk) => chunks.push(chunk));
    audioStream.on('end', () => {
      try { tts.close(); } catch (_) {}
      resolve(Buffer.concat(chunks));
    });
    audioStream.on('error', (err) => {
      try { tts.close(); } catch (_) {}
      reject(err);
    });
  });
}

async function synthesizeToFile(rawText, { voice = 'en-IN-NeerjaNeural', rate = '+5%' } = {}) {
  ensureAudioDir();
  const cleaned = cleanTextForSpeech(rawText);
  if (!cleaned) {
    throw new Error('Nothing to speak.');
  }
  const validVoice = INDIAN_VOICES.some(v => v.id === voice) ? voice : 'en-IN-NeerjaNeural';
  const segments = splitForTts(cleaned);
  const buffers = [];

  for (const seg of segments) {
    buffers.push(await synthesizeSegment(seg, validVoice, rate));
  }

  const fileName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.mp3`;
  const filePath = path.join(AUDIO_DIR, fileName);
  fs.writeFileSync(filePath, Buffer.concat(buffers));
  pruneOldAudioFiles();

  return {
    fileName,
    url: `/audio/${fileName}`,
    cleanedText: cleaned
  };
}

function pruneOldAudioFiles(maxFiles = 90) {
  try {
    ensureAudioDir();
    const files = fs.readdirSync(AUDIO_DIR)
      .filter(f => f.endsWith('.mp3'))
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
  cleanTextForSpeech,
  splitForTts
};
