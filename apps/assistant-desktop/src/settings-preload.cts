/** 仅供本地配置窗口使用，远程平台窗口不加载本模块。 */
import electron = require("electron");
const { contextBridge, ipcRenderer } = electron;

contextBridge.exposeInMainWorld("desktopSettings", {
    read: (): Promise<{ origin: string; allowLocalHttp: boolean }> =>
        ipcRenderer.invoke("desktop:settings:read") as Promise<{
            origin: string;
            allowLocalHttp: boolean;
        }>,
    save: (origin: string, allowLocalHttp: boolean): Promise<void> =>
        ipcRenderer.invoke("desktop:settings:save", origin, allowLocalHttp) as Promise<void>,
});
