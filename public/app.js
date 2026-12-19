const audioEl = document.getElementById('audioEl');
const hotkeyPill = document.getElementById('hotkeyPill');
const hotkeyLabel = document.getElementById('hotkeyLabel');
const sidebarTip = document.getElementById('sidebarTip');
const apiKeyBanner = document.getElementById('apiKeyBanner');
const statusBadge = document.getElementById('statusBadge');
const nowTitle = document.getElementById('nowTitle');
const nowSubtitle = document.getElementById('nowSubtitle');
const seekBar = document.getElementById('seekBar');
const currentTimeEl = document.getElementById('currentTime');
const totalTimeEl = document.getElementById('totalTime');
const playPauseBtn = document.getElementById('playPauseBtn');
const stopBtn = document.getElementById('stopBtn');
const playbackRateEl = document.getElementById('playbackRate');
const transcriptTextEl = document.getElementById('transcriptText');

// Voice, Language, Speed & Search controls
const langPills = document.querySelectorAll('.lang-pill');
const voiceCards = document.querySelectorAll('.voice-card');
const femaleVoiceName = document.getElementById('femaleVoiceName');
const femaleVoiceSub = document.getElementById('femaleVoiceSub');
const maleVoiceName = document.getElementById('maleVoiceName');
const maleVoiceSub = document.getElementById('maleVoiceSub');
const previewVoiceBtn = document.getElementById('previewVoiceBtn');
const speechSpeedSlider = document.getElementById('speechSpeedSlider');
const speedValueLabel = document.getElementById('speedValueLabel');
const circleSearchBtn = document.getElementById('circleSearchBtn');
const sidebarShapeBtns = document.querySelectorAll('.mini-seg-btn');
const circleShapeHomeSelect = document.getElementById('circleShapeHomeSelect');
const floatingPillHomeChk = document.getElementById('floatingPillHomeChk');
const historyWrap = document.getElementById('historyWrap');
const historyList = document.getElementById('historyList');
const askForm = document.getElementById('askForm');
const askInput = document.getElementById('askInput');
const askBtn = document.getElementById('askBtn');

// Settings controls
const bannerSettingsBtn = document.getElementById('bannerSettingsBtn');
const apiKeyInput = document.getElementById('apiKeyInput');
const testKeyBtn = document.getElementById('testKeyBtn');
const keyTestResult = document.getElementById('keyTestResult');
const modelSelect = document.getElementById('modelSelect');
const saveSettingsBtn = document.getElementById('saveSettingsBtn');
const hotkeyModeSelect = document.getElementById('hotkeyModeSelect');
const circleShapeSelect = document.getElementById('circleShapeSelect');
const floatingPillChk = document.getElementById('floatingPillChk');
const hotkeyEnabledChk = document.getElementById('hotkeyEnabledChk');
const autostartChk = document.getElementById('autostartChk');

let state = {
  config: null,
  currentItem: null,
  searchHistory: []
};

function speedLabelText(val) {
  const s = Number(val) || 1;
  return `${s.toFixed(2).replace(/\.00$/, '.0').replace(/(\.\d)0$/, '$1')}x`;
}

async function saveConfigPartial(partial) {
  const res = await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(partial)
  });
  const data = await res.json();
  if (data.config) applyConfig(data.config);
  if (data.hotkeyStatus) updateHotkeyPill(data.hotkeyStatus);
}

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function setStatusBadge(phase, text) {
  statusBadge.textContent = text || phase;
  statusBadge.className = 'status-badge';
  if (phase === 'thinking' || phase === 'synthesizing') {
    statusBadge.classList.add('status-busy');
  } else if (phase === 'speaking') {
    statusBadge.classList.add('status-speaking');
  } else if (phase === 'error') {
    statusBadge.classList.add('status-error');
  }
}

function shortcutText(mode) {
  if (mode === 'right') return 'Right Shift × 2';
  if (mode === 'any') return 'Any Shift × 2';
  return 'Left Shift × 2';
}

function updateHotkeyPill(status) {
  const label = shortcutText(state.config?.hotkeyMode);
  hotkeyPill.className = 'pill';
  if (status === 'listening') {
    hotkeyPill.classList.add('pill-live');
    hotkeyLabel.textContent = `${label}: Active`;
  } else if (status === 'starting' || status === 'restarting') {
    hotkeyPill.classList.add('pill-warn');
    hotkeyLabel.textContent = 'Shortcut: Starting...';
  } else {
    hotkeyPill.classList.add('pill-muted');
    hotkeyLabel.textContent = 'Shortcut: Off';
  }
}

function updatePlayerControls() {
  const hasAudio = Boolean(state.currentItem && state.currentItem.audioUrl);
  playPauseBtn.disabled = !hasAudio;
  stopBtn.disabled = !hasAudio;
  seekBar.disabled = !hasAudio;
  playPauseBtn.textContent = audioEl.paused ? '▶' : '⏸';
}

function showResultItem(item, { playedNatively = false, autoPlay = true } = {}) {
  if (!item) return;
  state.currentItem = item;
  if (item.source === 'circle') {
    state.searchHistory = [item, ...state.searchHistory.filter(x => x.id !== item.id)].slice(0, 10);
    renderHistory();
  }

  nowTitle.textContent = item.title;
  nowSubtitle.textContent = playedNatively
    ? `${item.subtitle || ''} • Speaking via PC`
    : (item.subtitle || '');
  transcriptTextEl.textContent = item.text;
  transcriptTextEl.classList.remove('muted');

  if (!item.audioUrl) {
    audioEl.pause();
    audioEl.removeAttribute('src');
    setStatusBadge('idle', 'Ready');
    updatePlayerControls();
    return;
  }

  audioEl.src = item.audioUrl;
  if (playedNatively) {
    audioEl.pause();
    setStatusBadge('speaking', 'Speaking on PC');
    updatePlayerControls();
    return;
  }

  if (autoPlay) {
    audioEl.playbackRate = Number(playbackRateEl.value) || 1;
    audioEl.play().catch(() => {});
    setStatusBadge('speaking', 'Speaking');
  }
  updatePlayerControls();
}

function renderHistory() {
  if (!state.searchHistory.length) {
    historyWrap.classList.add('hidden');
    return;
  }
  historyWrap.classList.remove('hidden');
  historyList.innerHTML = '';
  for (const item of state.searchHistory) {
    const btn = document.createElement('button');
    btn.className = 'history-item';
    btn.textContent = `${item.title} — ${item.text.slice(0, 75)}${item.text.length > 75 ? '...' : ''}`;
    btn.onclick = () => showResultItem(item, { playedNatively: false, autoPlay: Boolean(item.audioUrl) });
    historyList.appendChild(btn);
  }
}

// Search & Voice listeners
langPills.forEach((pill) => {
  pill.addEventListener('click', () => {
    const language = pill.dataset.lang;
    langPills.forEach(p => p.classList.toggle('active', p === pill));
    saveConfigPartial({ language });
  });
});

voiceCards.forEach((card) => {
  card.addEventListener('click', () => {
    const voiceGender = card.dataset.gender;
    voiceCards.forEach(c => c.classList.toggle('active', c === card));
    saveConfigPartial({ voiceGender });
  });
});

previewVoiceBtn.addEventListener('click', async () => {
  previewVoiceBtn.disabled = true;
  previewVoiceBtn.textContent = 'Loading...';
  try {
    const res = await fetch('/api/voice/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        language: state.config?.language,
        voiceGender: state.config?.voiceGender,
        speechSpeed: Number(speechSpeedSlider.value)
      })
    });
    const data = await res.json();
    if (res.ok && data.audioUrl) {
      audioEl.src = data.audioUrl;
      audioEl.playbackRate = 1;
      audioEl.play().catch(() => {});
      setStatusBadge('speaking', 'Voice Preview');
    } else {
      setStatusBadge('error', data.error || 'Preview failed');
    }
  } finally {
    previewVoiceBtn.disabled = false;
    previewVoiceBtn.textContent = 'Test Voice';
  }
});

speechSpeedSlider.addEventListener('input', () => {
  speedValueLabel.textContent = speedLabelText(speechSpeedSlider.value);
});

speechSpeedSlider.addEventListener('change', () => {
  saveConfigPartial({ speechSpeed: Number(speechSpeedSlider.value) });
});

circleSearchBtn.addEventListener('click', () => {
  fetch('/api/circle/open', { method: 'POST' }).catch(() => {});
});

sidebarShapeBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    saveConfigPartial({ circleShape: btn.dataset.shape });
  });
});

circleShapeHomeSelect.addEventListener('change', () => {
  saveConfigPartial({ circleShape: circleShapeHomeSelect.value });
});

circleShapeSelect.addEventListener('change', () => {
  saveConfigPartial({ circleShape: circleShapeSelect.value });
});

floatingPillHomeChk.addEventListener('change', () => {
  saveConfigPartial({ floatingPill: floatingPillHomeChk.checked });
});

floatingPillChk.addEventListener('change', () => {
  saveConfigPartial({ floatingPill: floatingPillChk.checked });
});

hotkeyModeSelect.addEventListener('change', () => {
  saveConfigPartial({ hotkeyMode: hotkeyModeSelect.value });
});

hotkeyEnabledChk.addEventListener('change', () => {
  saveConfigPartial({ hotkeyEnabled: hotkeyEnabledChk.checked });
});

autostartChk.addEventListener('change', async () => {
  const res = await fetch('/api/autostart', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: autostartChk.checked })
  });
  const data = await res.json();
  if (data.ok) {
    autostartChk.checked = Boolean(data.autostartEnabled);
  }
});

// Audio events
audioEl.addEventListener('loadedmetadata', () => {
  totalTimeEl.textContent = formatTime(audioEl.duration);
});

audioEl.addEventListener('timeupdate', () => {
  if (!audioEl.duration) return;
  seekBar.value = (audioEl.currentTime / audioEl.duration) * 100;
  currentTimeEl.textContent = formatTime(audioEl.currentTime);
});

audioEl.addEventListener('play', () => {
  setStatusBadge('speaking', 'Speaking');
  updatePlayerControls();
});

audioEl.addEventListener('pause', () => {
  if (!audioEl.ended && state.currentItem) {
    setStatusBadge('idle', 'Paused');
  }
  updatePlayerControls();
});

audioEl.addEventListener('ended', () => {
  setStatusBadge('idle', 'Ready');
  updatePlayerControls();
});

seekBar.addEventListener('input', () => {
  if (!audioEl.duration) return;
  audioEl.currentTime = (Number(seekBar.value) / 100) * audioEl.duration;
});

playbackRateEl.addEventListener('change', () => {
  audioEl.playbackRate = Number(playbackRateEl.value) || 1;
});

playPauseBtn.addEventListener('click', () => {
  if (audioEl.paused) audioEl.play().catch(() => {});
  else audioEl.pause();
});

stopBtn.addEventListener('click', async () => {
  audioEl.pause();
  audioEl.currentTime = 0;
  await fetch('/api/audio/stop', { method: 'POST' }).catch(() => {});
  setStatusBadge('idle', 'Stopped');
  updatePlayerControls();
});

// Tabs
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(btn.dataset.tab).classList.add('active');
  });
});

// Follow-up Question
askForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = askInput.value.trim();
  if (!q) return;

  askBtn.disabled = true;
  try {
    const res = await fetch('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: q,
        contextText: state.currentItem ? state.currentItem.text : ''
      })
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusBadge('error', data.error || 'Failed to answer');
      return;
    }
    askInput.value = '';
    showResultItem(data.item, { playedNatively: false, autoPlay: true });
  } finally {
    askBtn.disabled = false;
  }
});

// Settings tab navigation
function openSettings() {
  keyTestResult.textContent = '';
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === 'settingsTab'));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'settingsTab'));
}

bannerSettingsBtn.addEventListener('click', openSettings);

testKeyBtn.addEventListener('click', async () => {
  keyTestResult.textContent = 'Testing...';
  const res = await fetch('/api/config/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      apiKey: apiKeyInput.value.trim() || '__KEEP__',
      model: modelSelect.value
    })
  });
  const data = await res.json();
  if (data.ok) {
    keyTestResult.textContent = 'Key is working!';
    keyTestResult.style.color = '#198737';
  } else {
    keyTestResult.textContent = data.error || 'Test failed';
    keyTestResult.style.color = '#d92b20';
  }
});

saveSettingsBtn.addEventListener('click', async () => {
  const payload = { model: modelSelect.value };
  if (apiKeyInput.value.trim()) payload.apiKey = apiKeyInput.value.trim();
  await saveConfigPartial(payload);
  apiKeyInput.value = '';
  keyTestResult.textContent = 'Saved!';
  keyTestResult.style.color = '#198737';
});

function applyConfig(cfg) {
  state.config = cfg;
  apiKeyBanner.classList.toggle('hidden', cfg.hasApiKey);
  apiKeyInput.placeholder = cfg.hasApiKey
    ? `Saved key (${cfg.maskedKey}) — leave blank to keep`
    : 'Paste your Gemini API key...';
  modelSelect.value = cfg.model;

  const lang = cfg.language || 'en-IN';
  langPills.forEach(p => p.classList.toggle('active', p.dataset.lang === lang));

  if (lang === 'hi-IN') {
    femaleVoiceName.textContent = 'Swara';
    femaleVoiceSub.textContent = 'Female · Hindi';
    maleVoiceName.textContent = 'Madhur';
    maleVoiceSub.textContent = 'Male · Hindi';
  } else {
    const subTag = lang === 'hinglish' ? 'Hinglish' : 'Indian English';
    femaleVoiceName.textContent = 'Neerja';
    femaleVoiceSub.textContent = `Female · ${subTag}`;
    maleVoiceName.textContent = 'Prabhat';
    maleVoiceSub.textContent = `Male · ${subTag}`;
  }

  const gender = cfg.voiceGender || 'female';
  voiceCards.forEach(c => c.classList.toggle('active', c.dataset.gender === gender));

  const spd = Number(cfg.speechSpeed) || 1.05;
  speechSpeedSlider.value = String(spd);
  speedValueLabel.textContent = speedLabelText(spd);

  const shape = cfg.circleShape === 'circle' ? 'circle' : 'box';
  circleShapeSelect.value = shape;
  circleShapeHomeSelect.value = shape;
  sidebarShapeBtns.forEach(b => b.classList.toggle('active', b.dataset.shape === shape));

  const pillOn = cfg.floatingPill !== false;
  floatingPillChk.checked = pillOn;
  floatingPillHomeChk.checked = pillOn;

  hotkeyModeSelect.value = cfg.hotkeyMode || 'left';
  hotkeyEnabledChk.checked = cfg.hotkeyEnabled !== false;
  sidebarTip.textContent = `Press ${shortcutText(cfg.hotkeyMode)} anywhere`;
  nowTitle.textContent = state.currentItem
    ? state.currentItem.title
    : `Press ${shortcutText(cfg.hotkeyMode).toLowerCase()} to search anything on screen`;
}

// WebSocket live updates
function connectWs() {
  const ws = new WebSocket(`ws://${location.host}`);
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.type === 'hotkey_status') {
      updateHotkeyPill(msg.status);
    } else if (msg.type === 'status') {
      setStatusBadge(msg.phase, msg.message);
    } else if (msg.type === 'play_item') {
      showResultItem(msg.item, { playedNatively: Boolean(msg.playedNatively) });
    } else if (msg.type === 'config_updated') {
      if (msg.config) applyConfig(msg.config);
    } else if (msg.type === 'force_stop') {
      audioEl.pause();
      audioEl.currentTime = 0;
      setStatusBadge('idle', 'Stopped');
      updatePlayerControls();
    }
  };
  ws.onclose = () => {
    setTimeout(connectWs, 1500);
  };
}

async function init() {
  const res = await fetch('/api/config');
  const data = await res.json();
  applyConfig(data.config);
  updateHotkeyPill(data.hotkeyStatus);
  autostartChk.checked = Boolean(data.autostartEnabled);
  connectWs();
}

init();
