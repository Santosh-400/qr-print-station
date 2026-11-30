const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('qrStationSetup', {
  getDefaults: () => ipcRenderer.invoke('setup:defaults'),
  save: config => ipcRenderer.invoke('setup:save', config),
  onDefaults(callback) {
    const listener = (_event, defaults) => callback(defaults);
    ipcRenderer.once('setup:defaults', listener);
  }
});
