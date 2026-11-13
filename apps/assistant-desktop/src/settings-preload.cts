/** 仅供本地配置窗口使用，远程平台窗口不加载本模块。 */
import electron = require("electron");
const { contextBridge, ipcRenderer } = electron;

contextBridge.exposeInMainWorld("desktopSettings", {
    read: (): Promise<string> => ipcRenderer.invoke("desktop:settings:read") as Promise<string>,
    save: (origin: string): Promise<void> =>
        ipcRenderer.invoke("desktop:settings:save", origin) as Promise<void>,
});
