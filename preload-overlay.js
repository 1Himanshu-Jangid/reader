const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sunooOverlay', {
  onHighlight: (cb) => ipcRenderer.on('highlight', (_e, data) => cb(data)),
  onPillStatus: (cb) => ipcRenderer.on('pill-status', (_e, data) => cb(data)),
  pillAction: (action, payload) => ipcRenderer.send('pill-action', { action, payload }),
  openMain: () => ipcRenderer.send('open-main'),
  onAudioCmd: (cb) => ipcRenderer.on('audio-cmd', (_e, data) => cb(data)),
  emitHighlight: (rect) => ipcRenderer.send('audio-highlight', rect),
  emitMouse: (pos) => ipcRenderer.send('audio-mouse', pos),
  emitEnded: (payload) => ipcRenderer.send('audio-ended', payload)
});
