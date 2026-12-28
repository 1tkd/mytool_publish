const { contextBridge, ipcRenderer, webFrame } = require('electron');
// チャンネルや任意の invoke を画面へ公開しない。
contextBridge.exposeInMainWorld('mdkitNative', {
  openFileDialog: () => ipcRenderer.invoke('mdkit:open-file'),
  openFolderDialog: () => ipcRenderer.invoke('mdkit:open-folder'),
  listDir: (path) => ipcRenderer.invoke('mdkit:list', path),
  readFile: (path) => ipcRenderer.invoke('mdkit:read', path),
  writeText: (path, bytes, expectedSha256) => ipcRenderer.invoke('mdkit:write', path, bytes, expectedSha256),
  createFile: (folder, name, bytes) => ipcRenderer.invoke('mdkit:create', folder, name, bytes),
  openExternal: (url) => ipcRenderer.invoke('mdkit:external', url),
  setZoom: (factor) => { if (Number.isFinite(factor)) webFrame.setZoomFactor(Math.max(0.5, Math.min(3, factor))); },
  setTheme: (source) => ipcRenderer.invoke('mdkit:theme', source),
  paste: () => ipcRenderer.invoke('mdkit:paste'),
  rememberLocation: (folder, file) => ipcRenderer.invoke('mdkit:remember-location', folder, file),
  initialFile: () => ipcRenderer.invoke('mdkit:initial'),
  allowImage: (path) => ipcRenderer.invoke('mdkit:image', path),
  watchFile: (path) => ipcRenderer.invoke('mdkit:watch', path),
  onFileChanged: (cb) => {
    const listener = (_event, path) => cb(path);
    ipcRenderer.on('mdkit:changed', listener);
    return () => ipcRenderer.removeListener('mdkit:changed', listener);
  },
  saveCopy: (path, bytes) => ipcRenderer.invoke('mdkit:save-copy', path, bytes),
  openWindow: (path, hash) => ipcRenderer.invoke('mdkit:open-window', path, hash),
  revealFile: (path) => ipcRenderer.invoke('mdkit:reveal-file', path),
  trashFile: (path) => ipcRenderer.invoke('mdkit:trash-file', path),
  onOpenFile: (cb) => {
    const listener = (_event, path) => cb(path);
    ipcRenderer.on('mdkit:open', listener);
    return () => ipcRenderer.removeListener('mdkit:open', listener);
  },
});
