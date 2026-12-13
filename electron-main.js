const path = require('path');
const { app, BrowserWindow, Tray, Menu, shell, nativeImage } = require('electron');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

const isHiddenStart = process.argv.includes('--hidden');
const ICON_ICO = path.join(__dirname, 'assets', 'sunoo.ico');
const ICON_PNG = path.join(__dirname, 'assets', 'sunoo.png');
const APP_URL = 'http://127.0.0.1:4789';

let mainWindow = null;
let tray = null;
let isQuitting = false;
let serverModule = null;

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
    createTray();
    createWindow();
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
  if (serverModule?.shutdown) {
    serverModule.shutdown();
  }
});
