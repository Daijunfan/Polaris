const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('polarisDesktop', {
  isElectron: true,
  platform: process.platform,
  showItemInFolder: filePath => ipcRenderer.invoke('polaris:show-in-folder', filePath),
  openPath: filePath => ipcRenderer.invoke('polaris:open-path', filePath),
  openExport: payload => ipcRenderer.invoke('polaris:open-export', payload),
  onDownloadDone: callback => {
    if (typeof callback !== 'function') return () => {}
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on('polaris:download-done', listener)
    return () => ipcRenderer.removeListener('polaris:download-done', listener)
  },
  onDownloadFailed: callback => {
    if (typeof callback !== 'function') return () => {}
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on('polaris:download-failed', listener)
    return () => ipcRenderer.removeListener('polaris:download-failed', listener)
  },
  onOpenSettings: callback => {
    if (typeof callback !== 'function') return () => {}
    const listener = () => callback()
    ipcRenderer.on('polaris:open-settings', listener)
    return () => ipcRenderer.removeListener('polaris:open-settings', listener)
  },
})
