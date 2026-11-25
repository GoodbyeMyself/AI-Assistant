/** 本机顶栏仅将菜单按钮绑定到当前窗口的菜单命令。 */
import electron = require("electron");

window.addEventListener("DOMContentLoaded", () => {
    document.querySelector("#app-menu")?.addEventListener("click", () => {
        void electron.ipcRenderer.invoke("desktop:titlebar:menu");
    });
});
