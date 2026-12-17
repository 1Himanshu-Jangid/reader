const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sunooOverlay', {
  onPillStatus: (cb) => ipcRenderer.on('pill-status', (_e, data) => cb(data)),
  pillAction: (action, payload) => ipcRenderer.send('pill-action', { action, payload }),
  openMain: () => ipcRenderer.send('open-main'),
  onAudioCmd: (cb) => ipcRenderer.on('audio-cmd', (_e, data) => cb(data)),
  emitMouse: (pos) => ipcRenderer.send('audio-mouse', pos),
  emitEnded: (payload) => ipcRenderer.send('audio-ended', payload),
  onCircleOpen: (cb) => ipcRenderer.on('circle-open', (_e, data) => cb(data)),
  circleReadyShow: () => ipcRenderer.send('circle-ready-show'),
  closeCircle: (stopAudio = true) => ipcRenderer.send('circle-close', { stopAudio })
});
