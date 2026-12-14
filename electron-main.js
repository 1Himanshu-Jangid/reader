const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { app, BrowserWindow, Tray, Menu, shell, nativeImage, screen, ipcMain, desktopCapturer } = require('electron');
const { loadConfig } = require('./services/config');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

const isHiddenStart = process.argv.includes('--hidden');
const ICON_ICO = path.join(__dirname, 'assets', 'sunoo.ico');
const ICON_PNG = path.join(__dirname, 'assets', 'sunoo.png');
const PRELOAD_PATH = path.join(__dirname, 'preload-overlay.js');
const MOUSE_DAEMON_SCRIPT = path.join(__dirname, 'scripts', 'mouse-daemon.ps1');
const APP_URL = 'http://127.0.0.1:4789';

let mainWindow = null;
let pillWindow = null;
let audioWindow = null;
let mouseDaemonProc = null;
let tray = null;
let isQuitting = false;
let serverModule = null;
let pillHideTimer = null;

function ensureMouseDaemon() {
  if (mouseDaemonProc) return;
  try {
    mouseDaemonProc = spawn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', MOUSE_DAEMON_SCRIPT],
      { windowsHide: true }
    );
    mouseDaemonProc.on('exit', () => { mouseDaemonProc = null; });
    mouseDaemonProc.on('error', () => { mouseDaemonProc = null; });
  } catch (_) {}
}

function sendMouseCommand(cmd) {
  ensureMouseDaemon();
  if (mouseDaemonProc && mouseDaemonProc.stdin && !mouseDaemonProc.killed) {
    try { mouseDaemonProc.stdin.write(cmd + '\n'); } catch (_) {}
  }
}

function createAudioWindow() {
  if (audioWindow && !audioWindow.isDestroyed()) return;
  audioWindow = new BrowserWindow({
    width: 120,
    height: 120,
    show: false,
    skipTaskbar: true,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  audioWindow.loadURL(`${APP_URL}/audio.html`);
}

function createWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }

  mainWindow = new BrowserWindow({
    width: 500,
    height: 820,
    minWidth: 420,
    minHeight: 680,
    title: 'Sunoo',
    icon: ICON_ICO,
    backgroundColor: '#f5f5f7',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadURL(APP_URL);

  mainWindow.once('ready-to-show', () => {
    if (!isHiddenStart || mainWindow._showRequested) {
      mainWindow.show();
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

let lastCapturedImage = null;

async function fastCaptureToFile(outPngPath) {
  const disp = screen.getPrimaryDisplay();
  const sf = disp.scaleFactor || 1;
  const physW = Math.round(disp.size.width * sf);
  const physH = Math.round(disp.size.height * sf);
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: physW, height: physH }
  });
  const src = sources[0];
  if (!src || src.thumbnail.isEmpty()) return null;
  lastCapturedImage = src.thumbnail;
  const pngBuf = src.thumbnail.toPNG();
  fs.writeFileSync(outPngPath, pngBuf);
  const sz = src.thumbnail.getSize();
  return {
    base64: pngBuf.toString('base64'),
    width: sz.width,
    height: sz.height
  };
}

function fastCropToJpegBase64(rect) {
  if (!lastCapturedImage || lastCapturedImage.isEmpty()) return null;
  const sz = lastCapturedImage.getSize();
  const cx = Math.max(0, Math.min(rect.x || 0, sz.width - 1));
  const cy = Math.max(0, Math.min(rect.y || 0, sz.height - 1));
  const cw = rect.w > 40 ? Math.min(rect.w, sz.width - cx) : sz.width - cx;
  const ch = rect.h > 40 ? Math.min(rect.h, sz.height - cy) : sz.height - cy;
  let cropped = lastCapturedImage.crop({ x: cx, y: cy, width: cw, height: ch });
  if (cw > 1280) {
    cropped = cropped.resize({ width: 1280, quality: 'good' });
  }
  return cropped.toJPEG(78).toString('base64');
}
function createPillWindow() {
  if (pillWindow && !pillWindow.isDestroyed()) return;
  const disp = screen.getPrimaryDisplay();
  const wa = disp.workArea;
  const width = 350;
  const height = 48;

  pillWindow = new BrowserWindow({
    x: wa.x + wa.width - width - 16,
    y: wa.y + wa.height - height - 14,
    width,
    height,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  pillWindow.setAlwaysOnTop(true, 'screen-saver');
  pillWindow.loadURL(`${APP_URL}/pill.html`);
  pillWindow.webContents.once('did-finish-load', () => {
    const cfg = loadConfig();
    pillWindow.webContents.send('pill-status', {
      phase: 'idle',
      message: 'Ready',
      shortMessage: 'Ready',
      speedRatio: cfg.speechSpeed || 1.05
    });
  });
}

function fadePillIn(win) {
  if (!win || win.isDestroyed()) return;
  if (!win.isVisible()) {
    try { win.setOpacity(0); } catch (_) {}
    win.showInactive();
    let op = 0.25;
    const step = () => {
      if (!win || win.isDestroyed()) return;
      try { win.setOpacity(Math.min(1, op)); } catch (_) {}
      if (op < 1) {
        op += 0.25;
        setTimeout(step, 22);
      }
    };
    setTimeout(step, 18);
  }
}

function updatePillStatus(st) {
  const cfg = loadConfig();
  if (!cfg.floatingPill) {
    if (pillWindow && !pillWindow.isDestroyed()) pillWindow.hide();
    return;
  }

  const activePhases = ['capturing', 'thinking', 'synthesizing', 'speaking', 'paused'];
  if (activePhases.includes(st.phase)) {
    if (pillHideTimer) {
      clearTimeout(pillHideTimer);
      pillHideTimer = null;
    }
    createPillWindow();
    fadePillIn(pillWindow);
    pillWindow.webContents.send('pill-status', st);
  } else {
    if (pillWindow && !pillWindow.isDestroyed() && pillWindow.isVisible()) {
      pillWindow.webContents.send('pill-status', st);
      if (pillHideTimer) clearTimeout(pillHideTimer);
      pillHideTimer = setTimeout(() => {
        if (pillWindow && !pillWindow.isDestroyed()) pillWindow.hide();
      }, 1100);
    }
  }
}

function createTray() {
  const icon = nativeImage.createFromPath(ICON_PNG).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip('Sunoo — Press Shift × 2 to read screen');

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Open Sunoo',
      click: () => {
        if (mainWindow) {
          mainWindow._showRequested = true;
          mainWindow.show();
          mainWindow.focus();
        } else {
          createWindow();
        }
      }
    },
    {
      label: 'Stop Speaking',
      click: () => {
        if (serverModule?.stopNativeAudio) {
          serverModule.stopNativeAudio();
        }
      }
    },
    { type: 'separator' },
    {
      label: 'Quit Sunoo',
      click: () => {
        isQuitting = true;
        if (serverModule?.shutdown) {
          serverModule.shutdown();
        }
        app.quit();
      }
    }
  ]);

  tray.setContextMenu(contextMenu);
  tray.on('click', () => {
    if (!mainWindow) {
      createWindow();
      return;
    }
    if (mainWindow.isVisible()) {
      mainWindow.focus();
    } else {
      mainWindow._showRequested = true;
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

ipcMain.on('open-main', () => {
  if (!mainWindow) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow._showRequested = true;
  mainWindow.show();
  mainWindow.focus();
});

ipcMain.on('audio-highlight', () => {});

ipcMain.on('audio-mouse', (_e, pos) => {
  if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
    sendMouseCommand(`MOVE:${Math.round(pos.x)},${Math.round(pos.y)}`);
  }
});

ipcMain.on('audio-ended', (_e, payload) => {
  if (serverModule?.notifyAudioQueueEnded && payload?.token) {
    serverModule.notifyAudioQueueEnded(payload.token);
  }
});

ipcMain.on('pill-action', (_e, { action, payload } = {}) => {
  if (!serverModule) return;
  if (action === 'pause') serverModule.pauseNativeAudio?.();
  else if (action === 'resume') serverModule.resumeNativeAudio?.();
  else if (action === 'stop') serverModule.stopNativeAudio?.();
  else if (action === 'rate') serverModule.setNativeSpeedRatio?.(payload?.rate, true);
});

app.on('second-instance', () => {
  if (!mainWindow) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow._showRequested = true;
  mainWindow.show();
  mainWindow.focus();
});

app.whenReady().then(() => {
  process.env.SUNOO_NO_TRAY = '1';
  process.env.SUNOO_EMBEDDED = '1';
  serverModule = require('./server.js');

  serverModule.readyPromise.then(() => {
    if (serverModule.setElectronHooks) {
      serverModule.setElectronHooks({
        captureScreen: fastCaptureToFile,
        cropJpegBase64: fastCropToJpegBase64
      });
    }
    ensureMouseDaemon();
    createTray();
    createWindow();
    createAudioWindow();
    createPillWindow();

    serverModule.serverEvents.on('status', updatePillStatus);
    serverModule.serverEvents.on('audio_cmd', (cmd) => {
      if (cmd?.cmd === 'start') {
        sendMouseCommand('RESET');
      }
      createAudioWindow();
      if (audioWindow && !audioWindow.isDestroyed()) {
        audioWindow.webContents.send('audio-cmd', cmd);
      }
    });

    if (isHiddenStart && tray) {
      tray.displayBalloon({
        title: 'Sunoo is running',
        content: 'Press Shift twice anywhere on your screen to read aloud.'
      });
    }
  }).catch((err) => {
    console.error('Failed to start Sunoo server:', err);
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  if (mouseDaemonProc) {
    try { mouseDaemonProc.kill(); } catch (_) {}
    mouseDaemonProc = null;
  }
  if (serverModule?.shutdown) {
    serverModule.shutdown();
  }
});
