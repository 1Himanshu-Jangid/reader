const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sunooOverlay', {
  onHighlight: (cb) => ipcRenderer.on('highlight', (_e, data) => cb(data)),
  onPillStatus: (cb) => ipcRenderer.on('pill-status', (_e, data) => cb(data)),
  openMain: () => ipcRenderer.send('open-main')
});
