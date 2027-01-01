const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pos', {
  call: (name, ...args) => ipcRenderer.invoke('call', name, args),
});
