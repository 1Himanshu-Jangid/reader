const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, '..', 'config.json');

const DEFAULTS = {
  apiKey: '',
  model: 'gemini-3.5-flash-lite',
  voice: 'en-IN-NeerjaNeural',
  speechRate: '+5%',
  style: 'simple',
  pagesPerChunk: 2,
  hotkeyEnabled: true,
  hotkeyMode: 'any'
};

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
    voice: cfg.voice,
    speechRate: cfg.speechRate,
    style: cfg.style,
    pagesPerChunk: cfg.pagesPerChunk,
    hotkeyEnabled: cfg.hotkeyEnabled,
    hotkeyMode: cfg.hotkeyMode
  };
}

module.exports = { loadConfig, saveConfig, toPublicConfig };
