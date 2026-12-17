const audioEl = document.getElementById('audioEl');
const hotkeyPill = document.getElementById('hotkeyPill');
const hotkeyLabel = document.getElementById('hotkeyLabel');
const apiKeyBanner = document.getElementById('apiKeyBanner');
const statusBadge = document.getElementById('statusBadge');
const nowTitle = document.getElementById('nowTitle');
const nowSubtitle = document.getElementById('nowSubtitle');
const seekBar = document.getElementById('seekBar');
const currentTimeEl = document.getElementById('currentTime');
const totalTimeEl = document.getElementById('totalTime');
const prevBtn = document.getElementById('prevBtn');
const playPauseBtn = document.getElementById('playPauseBtn');
const nextBtn = document.getElementById('nextBtn');
const stopBtn = document.getElementById('stopBtn');
const playbackRateEl = document.getElementById('playbackRate');
const transcriptTextEl = document.getElementById('transcriptText');

// Voice, Language, Speed & Mouse controls
const langPills = document.querySelectorAll('.lang-pill');
const voiceCards = document.querySelectorAll('.voice-card');
const femaleVoiceName = document.getElementById('femaleVoiceName');
const femaleVoiceSub = document.getElementById('femaleVoiceSub');
const maleVoiceName = document.getElementById('maleVoiceName');
const maleVoiceSub = document.getElementById('maleVoiceSub');
const podcastSubLabel = document.getElementById('podcastSubLabel');
const podcastModeChk = document.getElementById('podcastModeChk');
const floatingPillChk = document.getElementById('floatingPillChk');
const previewVoiceBtn = document.getElementById('previewVoiceBtn');
const speechSpeedSlider = document.getElementById('speechSpeedSlider');
const speedValueLabel = document.getElementById('speedValueLabel');
const styleSelect = document.getElementById('styleSelect');
const hotkeyModeSelect = document.getElementById('hotkeyModeSelect');
const circleLeftShiftChk = document.getElementById('circleLeftShiftChk');
const circleShapeSelect = document.getElementById('circleShapeSelect');
const sidebarShapeBtns = document.querySelectorAll('.mini-seg-btn');
const mouseFollowChk = document.getElementById('mouseFollowChk');
const mouseSubControls = document.getElementById('mouseSubControls');
const mouseGranularitySelect = document.getElementById('mouseGranularitySelect');
const mouseStyleSelect = document.getElementById('mouseStyleSelect');
const autoScrollChk = document.getElementById('autoScrollChk');
const hotkeyEnabledChk = document.getElementById('hotkeyEnabledChk');
const autostartChk = document.getElementById('autostartChk');

// PDF & Screen controls
const dropZone = document.getElementById('dropZone');
const pdfFileInput = document.getElementById('pdfFileInput');
const pdfFileLabel = document.getElementById('pdfFileLabel');
const pdfControls = document.getElementById('pdfControls');
const startPageInput = document.getElementById('startPageInput');
const pagesPerChunkSelect = document.getElementById('pagesPerChunkSelect');
const pdfCommandInput = document.getElementById('pdfCommandInput');
const startPdfBtn = document.getElementById('startPdfBtn');
const pdfWarning = document.getElementById('pdfWarning');

const screenCommandInput = document.getElementById('screenCommandInput');
const readScreenBtn = document.getElementById('readScreenBtn');
const circleSearchBtn = document.getElementById('circleSearchBtn');
const delayCaptureChk = document.getElementById('delayCaptureChk');
const historyWrap = document.getElementById('historyWrap');
const historyList = document.getElementById('historyList');

const askForm = document.getElementById('askForm');
const askInput = document.getElementById('askInput');
const askBtn = document.getElementById('askBtn');

// Settings View controls
const bannerSettingsBtn = document.getElementById('bannerSettingsBtn');
const apiKeyInput = document.getElementById('apiKeyInput');
const testKeyBtn = document.getElementById('testKeyBtn');
const keyTestResult = document.getElementById('keyTestResult');
const modelSelect = document.getElementById('modelSelect');
const saveSettingsBtn = document.getElementById('saveSettingsBtn');

let state = {
  config: null,
  activeJobId: null,
  playlist: [],
  currentIndex: -1,
  waitingForChunk: null,
  screenHistory: []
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

function playSoftChime() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.19);
  } catch (_) {}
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
  if (phase === 'capturing' || phase === 'thinking' || phase === 'synthesizing') {
    statusBadge.classList.add('status-busy');
  } else if (phase === 'speaking') {
    statusBadge.classList.add('status-speaking');
  } else if (phase === 'error') {
    statusBadge.classList.add('status-error');
  }
}

function updateHotkeyPill(status) {
  hotkeyPill.className = 'pill';
  if (status === 'listening') {
    hotkeyPill.classList.add('pill-live');
    hotkeyLabel.textContent = 'Shift × 2: Active';
  } else if (status === 'starting' || status === 'restarting') {
    hotkeyPill.classList.add('pill-warn');
    hotkeyLabel.textContent = 'Hotkey: Starting...';
  } else {
    hotkeyPill.classList.add('pill-muted');
    hotkeyLabel.textContent = 'Hotkey: Off';
  }
}

function updatePlayerControls() {
  const hasItem = state.currentIndex >= 0 && state.playlist[state.currentIndex];
  playPauseBtn.disabled = !hasItem;
  stopBtn.disabled = !hasItem && !state.activeJobId;
  seekBar.disabled = !hasItem;
  prevBtn.disabled = state.currentIndex <= 0;
  nextBtn.disabled = state.currentIndex < 0 || !state.playlist[state.currentIndex + 1];
  playPauseBtn.textContent = audioEl.paused ? '▶' : '⏸';
}

function playItemAt(index) {
  const item = state.playlist[index];
  if (!item) return;

  state.currentIndex = index;
  state.waitingForChunk = null;

  nowTitle.textContent = item.title;
  nowSubtitle.textContent = item.subtitle || '';
  transcriptTextEl.textContent = item.text;
  transcriptTextEl.classList.remove('muted');

  if (!item.audioUrl) {
    audioEl.pause();
    audioEl.removeAttribute('src');
    setStatusBadge('idle', 'Text Only');
    updatePlayerControls();
    return;
  }

  audioEl.src = item.audioUrl;
  audioEl.playbackRate = Number(playbackRateEl.value) || 1;
  audioEl.play().catch(() => {});
  setStatusBadge('speaking', 'Speaking');
  updatePlayerControls();

  if (item.source === 'pdf' && item.jobId) {
    fetch('/api/pdf/progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobId: item.jobId, chunkIndex: item.chunkIndex })
    }).catch(() => {});
  }
}

function playStandaloneItem(item, { playedNatively = false } = {}) {
  state.activeJobId = null;
  state.playlist = [item];
  if (item.source === 'screen') {
    state.screenHistory.unshift(item);
    state.screenHistory = state.screenHistory.slice(0, 10);
    renderHistory();
  }
  if (playedNatively) {
    state.currentIndex = 0;
    nowTitle.textContent = item.title;
    nowSubtitle.textContent = `${item.subtitle || ''} • Speaking via PC`;
    transcriptTextEl.textContent = item.text;
    transcriptTextEl.classList.remove('muted');
    audioEl.pause();
    audioEl.src = item.audioUrl;
    setStatusBadge('speaking', 'Speaking on PC');
    updatePlayerControls();
    return;
  }
  playItemAt(0);
}

function renderHistory() {
  if (!state.screenHistory.length) {
    historyWrap.classList.add('hidden');
    return;
  }
  historyWrap.classList.remove('hidden');
  historyList.innerHTML = '';
  for (const item of state.screenHistory) {
    const btn = document.createElement('button');
    btn.className = 'history-item';
    btn.textContent = `${item.title} — ${item.text.slice(0, 70)}...`;
    btn.onclick = () => playStandaloneItem(item);
    historyList.appendChild(btn);
  }
}

// Voice, Language & Mouse Controls Tab listeners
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

podcastModeChk.addEventListener('change', () => {
  saveConfigPartial({ podcastMode: podcastModeChk.checked });
});

floatingPillChk.addEventListener('change', () => {
  saveConfigPartial({ floatingPill: floatingPillChk.checked });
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

styleSelect.addEventListener('change', () => {
  saveConfigPartial({ style: styleSelect.value });
});

hotkeyModeSelect.addEventListener('change', () => {
  saveConfigPartial({ hotkeyMode: hotkeyModeSelect.value });
});

circleLeftShiftChk.addEventListener('change', () => {
  saveConfigPartial({ circleLeftShift: circleLeftShiftChk.checked });
});

circleShapeSelect.addEventListener('change', () => {
  saveConfigPartial({ circleShape: circleShapeSelect.value });
});

sidebarShapeBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    saveConfigPartial({ circleShape: btn.dataset.shape });
  });
});

circleSearchBtn.addEventListener('click', () => {
  fetch('/api/circle/open', { method: 'POST' }).catch(() => {});
});

mouseFollowChk.addEventListener('change', () => {
  mouseSubControls.classList.toggle('hidden', !mouseFollowChk.checked);
  saveConfigPartial({ mouseFollow: mouseFollowChk.checked });
});

mouseGranularitySelect.addEventListener('change', () => {
  saveConfigPartial({ mouseGranularity: mouseGranularitySelect.value });
});

mouseStyleSelect.addEventListener('change', () => {
  saveConfigPartial({ mouseStyle: mouseStyleSelect.value });
});

autoScrollChk.addEventListener('change', () => {
  saveConfigPartial({ autoScrollScreen: autoScrollChk.checked });
});

hotkeyEnabledChk.addEventListener('change', () => {
  saveConfigPartial({ hotkeyEnabled: hotkeyEnabledChk.checked });
});

pagesPerChunkSelect.addEventListener('change', () => {
  saveConfigPartial({ pagesPerChunk: Number(pagesPerChunkSelect.value) || 2 });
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
  if (!audioEl.ended && state.currentIndex >= 0) {
    setStatusBadge('idle', 'Paused');
  }
  updatePlayerControls();
});

audioEl.addEventListener('ended', () => {
  const nextIdx = state.currentIndex + 1;
  if (state.playlist[nextIdx]) {
    playItemAt(nextIdx);
  } else if (state.activeJobId) {
    const cur = state.playlist[state.currentIndex];
    if (cur && cur.chunkIndex + 1 < cur.totalChunks) {
      state.waitingForChunk = cur.chunkIndex + 1;
      setStatusBadge('thinking', 'Preparing next pages...');
    } else {
      state.activeJobId = null;
      setStatusBadge('idle', 'Finished PDF!');
    }
  } else {
    setStatusBadge('idle', 'Finished');
  }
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
  if (audioEl.paused) audioEl.play();
  else audioEl.pause();
});

prevBtn.addEventListener('click', () => {
  if (state.currentIndex > 0) playItemAt(state.currentIndex - 1);
});

nextBtn.addEventListener('click', () => {
  if (state.playlist[state.currentIndex + 1]) playItemAt(state.currentIndex + 1);
});

stopBtn.addEventListener('click', async () => {
  audioEl.pause();
  audioEl.currentTime = 0;
  await fetch('/api/audio/stop', { method: 'POST' }).catch(() => {});
  if (state.activeJobId) {
    state.activeJobId = null;
    await fetch('/api/pdf/stop', { method: 'POST' }).catch(() => {});
  }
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

// PDF Upload
dropZone.addEventListener('click', () => pdfFileInput.click());
dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('dragover');
});
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropZone.classList.remove('dragover');
  if (e.dataTransfer.files[0]) uploadPdfFile(e.dataTransfer.files[0]);
});
pdfFileInput.addEventListener('change', () => {
  if (pdfFileInput.files[0]) uploadPdfFile(pdfFileInput.files[0]);
});

async function uploadPdfFile(file) {
  if (!file.name.toLowerCase().endsWith('.pdf')) {
    alert('Please select a PDF file.');
    return;
  }
  pdfFileLabel.innerHTML = `<strong>Loading ${file.name}...</strong>`;
  pdfWarning.classList.add('hidden');

  const form = new FormData();
  form.append('pdf', file);

  const res = await fetch('/api/pdf/upload', { method: 'POST', body: form });
  const data = await res.json();
  if (!res.ok) {
    pdfFileLabel.innerHTML = `<strong>Upload failed</strong><p class="muted">${data.error}</p>`;
    return;
  }

  const { pdf } = data;
  pdfFileLabel.innerHTML = `<strong>${pdf.fileName}</strong><p class="muted">${pdf.totalPages} pages ready</p>`;
  startPageInput.max = pdf.totalPages;
  startPageInput.value = 1;
  pdfControls.classList.remove('hidden');

  if (pdf.lowTextPages && pdf.lowTextPages.length > 0) {
    pdfWarning.textContent = `Note: ${pdf.lowTextPages.length} page(s) look like scanned images. Open them on screen and press Shift × 2 to read visually!`;
    pdfWarning.classList.remove('hidden');
  }
}

startPdfBtn.addEventListener('click', async () => {
  startPdfBtn.disabled = true;
  setStatusBadge('thinking', 'Starting PDF explanation...');
  try {
    const res = await fetch('/api/pdf/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        startPage: Number(startPageInput.value) || 1,
        pagesPerChunk: Number(pagesPerChunkSelect.value) || 2,
        style: styleSelect.value,
        customCommand: pdfCommandInput.value
      })
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusBadge('error', data.error || 'Failed to start PDF');
      return;
    }
    audioEl.pause();
    state.activeJobId = data.jobId;
    state.playlist = new Array(data.totalChunks);
    state.currentIndex = -1;
    state.waitingForChunk = 0;
    nowTitle.textContent = `Preparing Page ${data.startPage} of ${data.totalPages}...`;
    nowSubtitle.textContent = 'First explanation will start speaking in a few seconds';
    updatePlayerControls();
  } finally {
    startPdfBtn.disabled = false;
  }
});

// Screen reading
screenCommandInput.addEventListener('change', () => {
  fetch('/api/screen/command', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ command: screenCommandInput.value })
  }).catch(() => {});
});

readScreenBtn.addEventListener('click', async () => {
  readScreenBtn.disabled = true;
  if (delayCaptureChk.checked) {
    setStatusBadge('capturing', 'Capturing in 2s... switch window!');
    await new Promise(r => setTimeout(r, 2000));
  }
  playSoftChime();
  try {
    const res = await fetch('/api/screen/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        command: screenCommandInput.value,
        playNatively: true
      })
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusBadge('error', data.error || 'Capture failed');
    } else if (data.item && !state.playlist.some(x => x && x.id === data.item.id)) {
      playStandaloneItem(data.item, { playedNatively: true });
    }
  } finally {
    readScreenBtn.disabled = false;
  }
});

// Follow-up Question
askForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = askInput.value.trim();
  if (!q) return;

  askBtn.disabled = true;
  const cur = state.playlist[state.currentIndex];
  try {
    const res = await fetch('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: q,
        contextText: cur ? cur.text : ''
      })
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusBadge('error', data.error || 'Failed to answer');
      return;
    }
    askInput.value = '';
    playStandaloneItem(data.item);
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
    podcastSubLabel.textContent = 'Swara & Madhur discuss together';
  } else {
    const subTag = lang === 'hinglish' ? 'Hinglish' : 'Indian English';
    femaleVoiceName.textContent = 'Neerja';
    femaleVoiceSub.textContent = `Female · ${subTag}`;
    maleVoiceName.textContent = 'Prabhat';
    maleVoiceSub.textContent = `Male · ${subTag}`;
    podcastSubLabel.textContent = 'Neerja & Prabhat discuss together';
  }

  const gender = cfg.voiceGender || 'female';
  voiceCards.forEach(c => c.classList.toggle('active', c.dataset.gender === gender));

  const spd = Number(cfg.speechSpeed) || 1.05;
  speechSpeedSlider.value = String(spd);
  speedValueLabel.textContent = speedLabelText(spd);

  podcastModeChk.checked = Boolean(cfg.podcastMode);
  floatingPillChk.checked = cfg.floatingPill !== false;
  styleSelect.value = cfg.style || 'simple';
  hotkeyModeSelect.value = cfg.hotkeyMode || 'any';
  circleLeftShiftChk.checked = cfg.circleLeftShift !== false;
  const shape = cfg.circleShape === 'circle' ? 'circle' : 'box';
  circleShapeSelect.value = shape;
  sidebarShapeBtns.forEach(b => b.classList.toggle('active', b.dataset.shape === shape));
  hotkeyEnabledChk.checked = cfg.hotkeyEnabled !== false;
  pagesPerChunkSelect.value = String(cfg.pagesPerChunk || 2);

  mouseFollowChk.checked = cfg.mouseFollow !== false;
  mouseSubControls.classList.toggle('hidden', !mouseFollowChk.checked);
  mouseGranularitySelect.value = cfg.mouseGranularity || 'word';
  mouseStyleSelect.value = cfg.mouseStyle || 'smooth';
  autoScrollChk.checked = cfg.autoScrollScreen !== false;
}

// WebSocket live updates
function connectWs() {
  const ws = new WebSocket(`ws://${location.host}`);
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.type === 'hotkey_status') {
      updateHotkeyPill(msg.status);
    } else if (msg.type === 'status') {
      if (msg.phase === 'capturing') playSoftChime();
      setStatusBadge(msg.phase, msg.message);
    } else if (msg.type === 'play_item') {
      playStandaloneItem(msg.item, { playedNatively: Boolean(msg.playedNatively) });
    } else if (msg.type === 'config_updated') {
      if (msg.config) applyConfig(msg.config);
    } else if (msg.type === 'force_stop') {
      audioEl.pause();
      audioEl.currentTime = 0;
      state.activeJobId = null;
      setStatusBadge('idle', 'Stopped');
      updatePlayerControls();
    } else if (msg.type === 'pdf_chunk_ready') {
      if (msg.jobId !== state.activeJobId) return;
      state.playlist[msg.chunkIndex] = msg.item;
      if (state.waitingForChunk === msg.chunkIndex || state.currentIndex === -1) {
        playItemAt(msg.chunkIndex);
      } else {
        updatePlayerControls();
      }
    } else if (msg.type === 'pdf_chunk_error') {
      if (msg.jobId === state.activeJobId) {
        setStatusBadge('error', msg.error);
      }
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
