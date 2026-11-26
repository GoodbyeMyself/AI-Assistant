/** 本机顶栏仅绑定当前窗口的菜单和会话侧边栏命令。 */
import electron = require("electron");

window.addEventListener("DOMContentLoaded", () => {
    electron.ipcRenderer.on("desktop:titlebar:login", (_event, login: boolean) => {
        document.body.toggleAttribute("data-login", login);
    });

    document.querySelectorAll<HTMLButtonElement>("button[data-menu]").forEach((button) => {
        button.addEventListener("click", () => {
            const x = Math.round(button.getBoundingClientRect().left);
            void electron.ipcRenderer.invoke("desktop:titlebar:menu", button.dataset["menu"], x);
        });
    });

    const sidebar = document.querySelector<HTMLButtonElement>("#sidebar-toggle");
    let updating = false;
    sidebar?.addEventListener("click", async () => {
        if (updating) return;
        updating = true;
        try {
            const collapsed: unknown = await electron.ipcRenderer.invoke(
                "desktop:titlebar:sidebar",
            );
            if (typeof collapsed !== "boolean") return;
            const label = collapsed ? "展开会话侧边栏" : "收起会话侧边栏";
            sidebar.setAttribute("aria-expanded", String(!collapsed));
            sidebar.setAttribute("aria-label", label);
            sidebar.title = label;
        } finally {
            updating = false;
        }
    });
});
