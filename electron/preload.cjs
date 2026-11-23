// único puente de la página con Electron: elegir una carpeta para la copia en la nube
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("desk", { pickFolder: () => ipcRenderer.invoke("pick-folder") });
