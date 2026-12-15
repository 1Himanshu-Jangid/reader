const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, '..', 'config.json');

const DEFAULTS = {
  apiKey: '',
  model: 'gemini-3.5-flash-lite',
  language: 'en-IN',
  voiceGender: 'female',
  voice: 'en-IN-NeerjaNeural',
  speechSpeed: 1.05,
  speechRate: '+5%',
  style: 'explain_lines',
  podcastMode: false,
  pagesPerChunk: 2,
  hotkeyEnabled: true,
  hotkeyMode: 'any',
  circleLeftShift: true,
  circleShape: 'box',
  mouseFollow: true,
  mouseGranularity: 'word',
  mouseStyle: 'smooth',
  highlightOverlay: false,
  floatingPill: true,
  autoScrollScreen: true
};

function speedToRate(speed) {
  const num = Number(speed);
  if (!Number.isFinite(num)) return '+5%';
  const clamped = Math.max(0.65, Math.min(2.0, num));
  const pct = Math.round((clamped - 1) * 100);
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}

function resolveVoice({ language = 'en-IN', voiceGender = 'female' } = {}) {
  const isMale = voiceGender === 'male';
  if (language === 'hi-IN') {
    return isMale ? 'hi-IN-MadhurNeural' : 'hi-IN-SwaraNeural';
  }
  return isMale ? 'en-IN-PrabhatNeural' : 'en-IN-NeerjaNeural';
}

function loadConfig() {
  let saved = {};
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      saved = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    }
  } catch (err) {
    console.error('Failed to read config.json:', err.message);
  }
  const merged = { ...DEFAULTS, ...saved };
  if (saved.voice && !saved.voiceGender) {
    merged.voiceGender = saved.voice.includes('Prabhat') || saved.voice.includes('Madhur') ? 'male' : 'female';
  }
  if (saved.voice && saved.voice.startsWith('hi-IN') && !saved.language) {
    merged.language = 'hi-IN';
  }
  merged.voice = resolveVoice(merged);
  if (saved.speechSpeed !== undefined) {
    merged.speechRate = speedToRate(saved.speechSpeed);
  }
  if (!merged.apiKey && process.env.GEMINI_API_KEY) {
    merged.apiKey = process.env.GEMINI_API_KEY;
  }
  return merged;
}

function saveConfig(partial) {
  const current = loadConfig();
  const next = { ...current };
  for (const key of Object.keys(DEFAULTS)) {
    if (partial[key] !== undefined) {
      if (key === 'apiKey' && partial[key] === '__KEEP__') continue;
      next[key] = partial[key];
    }
  }
  if (partial.voice !== undefined && partial.voiceGender === undefined) {
    next.voiceGender = partial.voice.includes('Prabhat') || partial.voice.includes('Madhur') ? 'male' : 'female';
  }
  next.voice = resolveVoice(next);
  if (partial.circleShape !== undefined) {
    next.circleShape = partial.circleShape === 'circle' ? 'circle' : 'box';
  }
  if (partial.speechSpeed !== undefined) {
    next.speechSpeed = Math.max(0.65, Math.min(2.0, Number(partial.speechSpeed) || 1.0));
    next.speechRate = speedToRate(next.speechSpeed);
  }
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function toPublicConfig(cfg) {
  const key = cfg.apiKey || '';
  const maskedKey = key.length > 8
    ? `${key.slice(0, 4)}...${key.slice(-4)}`
    : (key ? '****' : '');
  return {
    hasApiKey: Boolean(key),
    maskedKey,
    model: cfg.model,
    language: cfg.language,
    voiceGender: cfg.voiceGender,
    voice: cfg.voice,
    speechSpeed: cfg.speechSpeed,
    speechRate: cfg.speechRate,
    style: cfg.style,
    podcastMode: cfg.podcastMode,
    pagesPerChunk: cfg.pagesPerChunk,
    hotkeyEnabled: cfg.hotkeyEnabled,
    hotkeyMode: cfg.hotkeyMode,
    circleLeftShift: cfg.circleLeftShift !== false,
    circleShape: cfg.circleShape === 'circle' ? 'circle' : 'box',
    mouseFollow: cfg.mouseFollow,
    mouseGranularity: cfg.mouseGranularity,
    mouseStyle: cfg.mouseStyle,
    highlightOverlay: cfg.highlightOverlay,
    floatingPill: cfg.floatingPill,
    autoScrollScreen: cfg.autoScrollScreen
  };
}

module.exports = { loadConfig, saveConfig, toPublicConfig, speedToRate, resolveVoice };
