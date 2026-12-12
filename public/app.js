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

const dropZone = document.getElementById('dropZone');
const pdfFileInput = document.getElementById('pdfFileInput');
const pdfFileLabel = document.getElementById('pdfFileLabel');
const pdfControls = document.getElementById('pdfControls');
const startPageInput = document.getElementById('startPageInput');
const pdfStyleSelect = document.getElementById('pdfStyleSelect');
const pdfCommandInput = document.getElementById('pdfCommandInput');
const startPdfBtn = document.getElementById('startPdfBtn');
const pdfWarning = document.getElementById('pdfWarning');

const screenCommandInput = document.getElementById('screenCommandInput');
const readScreenBtn = document.getElementById('readScreenBtn');
const delayCaptureChk = document.getElementById('delayCaptureChk');
const historyWrap = document.getElementById('historyWrap');
const historyList = document.getElementById('historyList');

const askForm = document.getElementById('askForm');
const askInput = document.getElementById('askInput');
const askBtn = document.getElementById('askBtn');

const settingsModal = document.getElementById('settingsModal');
const openSettingsBtn = document.getElementById('openSettingsBtn');
const bannerSettingsBtn = document.getElementById('bannerSettingsBtn');
const closeSettingsBtn = document.getElementById('closeSettingsBtn');
const apiKeyInput = document.getElementById('apiKeyInput');
const testKeyBtn = document.getElementById('testKeyBtn');
const keyTestResult = document.getElementById('keyTestResult');
const modelSelect = document.getElementById('modelSelect');
const voiceSelect = document.getElementById('voiceSelect');
const speechRateSelect = document.getElementById('speechRateSelect');
const pagesPerChunkSelect = document.getElementById('pagesPerChunkSelect');
const hotkeyModeSelect = document.getElementById('hotkeyModeSelect');
const hotkeyEnabledChk = document.getElementById('hotkeyEnabledChk');
const saveSettingsBtn = document.getElementById('saveSettingsBtn');

let state = {
  config: null,
  activeJobId: null,
  playlist: [],
  currentIndex: -1,
  waitingForChunk: null,
  screenHistory: []
};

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
    nowSubtitle.textContent = `${item.subtitle || ''} • Speaking via Windows speaker`;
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
    pdfWarning.textContent = `Note: ${pdf.lowTextPages.length} page(s) look like scanned images. For those, open them on screen and double-press Right Shift!`;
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
        style: pdfStyleSelect.value,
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
      body: JSON.stringify({ command: screenCommandInput.value })
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusBadge('error', data.error || 'Capture failed');
    } else if (data.item) {
      // Also handled via WebSocket, but ensure playback if WS missed
      if (!state.playlist.some(x => x && x.id === data.item.id)) {
        playStandaloneItem(data.item);
      }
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

// Settings Modal
function openSettings() {
  keyTestResult.textContent = '';
  settingsModal.classList.remove('hidden');
}

function closeSettings() {
  settingsModal.classList.add('hidden');
}

openSettingsBtn.addEventListener('click', openSettings);
bannerSettingsBtn.addEventListener('click', openSettings);
closeSettingsBtn.addEventListener('click', closeSettings);
settingsModal.querySelector('.modal-backdrop').addEventListener('click', closeSettings);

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
    keyTestResult.style.color = '#4ade80';
  } else {
    keyTestResult.textContent = data.error || 'Test failed';
    keyTestResult.style.color = '#f87171';
  }
});

saveSettingsBtn.addEventListener('click', async () => {
  const payload = {
    model: modelSelect.value,
    voice: voiceSelect.value,
    speechRate: speechRateSelect.value,
    pagesPerChunk: Number(pagesPerChunkSelect.value) || 2,
    hotkeyMode: hotkeyModeSelect.value,
    hotkeyEnabled: hotkeyEnabledChk.checked
  };
  if (apiKeyInput.value.trim()) {
    payload.apiKey = apiKeyInput.value.trim();
  }
  const res = await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  applyConfig(data.config);
  apiKeyInput.value = '';
  closeSettings();
});

function applyConfig(cfg) {
  state.config = cfg;
  apiKeyBanner.classList.toggle('hidden', cfg.hasApiKey);
  apiKeyInput.placeholder = cfg.hasApiKey
    ? `Saved key (${cfg.maskedKey}) — leave blank to keep`
    : 'Paste your Gemini API key...';
  modelSelect.value = cfg.model;
  voiceSelect.value = cfg.voice;
  speechRateSelect.value = cfg.speechRate;
  pagesPerChunkSelect.value = String(cfg.pagesPerChunk || 2);
  pdfStyleSelect.value = cfg.style || 'simple';
  hotkeyModeSelect.value = cfg.hotkeyMode || 'any';
  hotkeyEnabledChk.checked = cfg.hotkeyEnabled !== false;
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
  connectWs();
}

init();
