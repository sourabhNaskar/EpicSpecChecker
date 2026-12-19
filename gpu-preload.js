const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('gpuApi', {
  tick: d => ipcRenderer.send('gpu:tick', d),
  done: d => ipcRenderer.send('gpu:done', d)
});
