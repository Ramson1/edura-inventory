const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("inventory", {
  getState: () => ipcRenderer.invoke("inventory:getState"),
  login: (payload) => ipcRenderer.invoke("inventory:login", payload),
  logout: () => ipcRenderer.invoke("inventory:logout"),
  saveSettings: (payload) => ipcRenderer.invoke("inventory:saveSettings", payload),
  saveItem: (payload) => ipcRenderer.invoke("inventory:saveItem", payload),
  applyMovement: (payload) => ipcRenderer.invoke("inventory:applyMovement", payload),
  sync: () => ipcRenderer.invoke("inventory:sync"),
  online: () => ipcRenderer.invoke("inventory:online"),
  exportData: (payload) => ipcRenderer.invoke("inventory:export", payload),
});
