/** 桌面薄壳：本机连接配置、隔离窗口与文件交互，业务执行全部由平台承担。 */
import {
    app,
    BrowserWindow,
    dialog,
    ipcMain,
    Menu,
    session,
    shell,
    WebContentsView,
} from "electron";
import type { IpcMainInvokeEvent, Session, WebContents } from "electron";
import { createHash } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { allowDownload, isExternalPage, isPlatformPage, platformOrigin } from "./policy.js";

const title = "企业智能助手";
const settingsUrl = new URL("./settings.html", import.meta.url).href;
const titlebarUrl = new URL("./titlebar.html", import.meta.url).href;
const titlebarHeight = 42;
const titlebarContentOffset = titlebarHeight + 1;
const compactTitlebar = process.platform === "win32";
const loginHeader =
    ".platform-login:not(:has(.platform-login-card--error)) > .platform-login-header";
const sidebarStyle = `
    .codex-workspace.assistant-workspace:has(> .assistant-conversations) {
        grid-template-columns: minmax(0, 1fr) !important;
    }
    .codex-workspace.assistant-workspace > .assistant-conversations {
        display: none !important;
    }
`;
let platformWindow: BrowserWindow | undefined;
let platformContents: WebContents | undefined;
let settingsWindow: BrowserWindow | undefined;
let currentOrigin: string | undefined;
let currentAllowLocalHttp = false;
let currentSession: Session | undefined;
let quitting = false;
let saving = false;
let transitioning = false;
let externalDialog = false;
const configuredSessions = new WeakSet<Session>();
const securePreferences = {
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    webviewTag: false,
};

/** 来源由窗口和精确本地文件共同限定，不接受远程页面调用。 */
function requireSettings(event: IpcMainInvokeEvent): void {
    if (
        !settingsWindow ||
        event.sender !== settingsWindow.webContents ||
        event.senderFrame?.url !== settingsUrl ||
        event.senderFrame !== event.sender.mainFrame
    )
        throw new Error("Settings access denied.");
}

/** 仅持久化地址，不读取或保存任何 Cookie 与业务凭据。 */
async function readOrigin(): Promise<string | undefined> {
    try {
        const parsed: unknown = JSON.parse(
            await readFile(join(app.getPath("userData"), "connection.json"), "utf8"),
        );
        if (!parsed || typeof parsed !== "object" || !("origin" in parsed)) return undefined;
        // 缺少开关的既有 HTTPS 设置继续按默认禁止 HTTP 读取。
        const allowLocalHttp = "allowLocalHttp" in parsed && parsed.allowLocalHttp === true;
        const origin = platformOrigin(parsed.origin, allowLocalHttp);
        currentAllowLocalHttp = allowLocalHttp;
        return origin;
    } catch {
        return undefined;
    }
}

/** 清理当前站点本地状态前先销毁页面，防止旧页面继续请求。 */
async function clearCurrent(): Promise<void> {
    transitioning = true;
    platformWindow?.destroy();
    platformWindow = undefined;
    if (currentSession) {
        await currentSession.closeAllConnections();
        await currentSession.clearStorageData();
        await currentSession.clearCache();
    }
}

/** 外部网页始终由用户确认，不将任意协议传给操作系统。 */
async function openExternal(value: string): Promise<void> {
    if (!isExternalPage(value) || externalDialog) return;
    externalDialog = true;
    try {
        const result = await dialog.showMessageBox({
            type: "question",
            title,
            message: "在系统浏览器中打开外部网页？",
            detail: new URL(value).origin,
            buttons: ["取消", "打开"],
            defaultId: 0,
            cancelId: 0,
        });
        if (result.response === 1) await shell.openExternal(value);
    } catch {
        dialog.showErrorBox(title, "无法打开外部网页。");
    } finally {
        externalDialog = false;
    }
}

/** 会话规则只安装一次，拒绝不受信的系统权限与下载发起者。 */
function configureSession(ses: Session, origin: string): void {
    if (configuredSessions.has(ses)) return;
    configuredSessions.add(ses);
    ses.setPermissionCheckHandler(
        (contents, permission, requestingOrigin, details) =>
            contents === platformContents &&
            details.isMainFrame &&
            requestingOrigin === origin &&
            permission === "clipboard-sanitized-write",
    );
    ses.setPermissionRequestHandler((contents, permission, callback, details) => {
        callback(
            contents === platformContents &&
                details.isMainFrame &&
                isPlatformPage(details.requestingUrl, origin) &&
                permission === "clipboard-sanitized-write",
        );
    });
    ses.on("will-download", (event, item, contents) => {
        if (
            contents !== platformContents ||
            !allowDownload({
                origin,
                initiator: item.getInitiatorOrigin(),
                userGesture: item.hasUserGesture(),
                urls: item.getURLChain(),
            })
        ) {
            event.preventDefault();
            return;
        }
        // 不设置自动保存路径，由系统对话框处理目录选择与同名覆盖确认。
        item.setSaveDialogOptions({ title: "保存文件" });
        item.once("done", (_event, state) => {
            if (state === "interrupted") dialog.showErrorBox(title, "文件下载未完成，请重新下载。");
        });
    });
}

/** 使用固定文案显示连接失败；不回显请求参数或敏感异常。 */
function showFailure(window: BrowserWindow, contents: WebContents): void {
    if (window.isDestroyed()) return;
    const html =
        '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><title>连接失败</title><body style="font:16px system-ui;padding:64px;color:#334155"><h1>暂时无法连接平台</h1><p>请检查网络与平台地址，然后通过应用菜单「重新连接」重试。</p></body>';
    void contents
        .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
        .catch(() => undefined);
    window.show();
}

/** Windows 将本机顶栏与远程内容分开，平台视图从原生按钮下方开始。 */
function attachPlatformView(window: BrowserWindow, ses: Session, origin: string): WebContents {
    if (!compactTitlebar) return window.webContents;

    const view = new WebContentsView({ webPreferences: { ...securePreferences, session: ses } });
    window.contentView.addChildView(view);
    window.removeMenu();

    const layout = () => {
        const { width, height } = window.getContentBounds();
        // 分隔线放在原生窗口按钮下方，避免按钮背景遮住右侧线段。
        view.setBounds({
            x: 0,
            y: titlebarContentOffset,
            width,
            height: height - titlebarContentOffset,
        });
    };
    layout();
    window.on("resize", layout);
    window.on("closed", () => view.webContents.close());

    const chrome = window.webContents;
    const contents = view.webContents;
    let loginView = true;
    let titlebarReady = false;
    let sidebarCollapsed = false;
    let sidebarCssKey: string | undefined;
    let documentVersion = 0;
    let sidebarUpdate = Promise.resolve();

    /** 只读取已批准文档的登录布局，结果仅控制本机标题栏样式。 */
    const showLoginBrand = (show: boolean) => {
        loginView = show;
        if (titlebarReady && !chrome.isDestroyed()) chrome.send("desktop:titlebar:login", show);
    };

    const watchLoginLayout = async () => {
        if (!isPlatformPage(contents.getURL(), origin)) {
            if (contents.getTitle() === "连接失败") showLoginBrand(false);
            return;
        }
        const version = documentVersion;
        try {
            await contents.insertCSS(`${loginHeader} { display: none !important; }`, {
                cssOrigin: "user",
            });
            while (!contents.isDestroyed() && version === documentVersion) {
                const result: unknown = await contents.executeJavaScriptInIsolatedWorld(1001, [
                    {
                        code: `new Promise(resolve => {
                            const check = () => {
                                const login = Boolean(document.querySelector(${JSON.stringify(loginHeader)}));
                                if (login === ${loginView}) return;
                                observer.disconnect();
                                resolve(login);
                            };
                            const observer = new MutationObserver(check);
                            observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
                            check();
                        })`,
                    },
                ]);
                if (version !== documentVersion || typeof result !== "boolean") return;
                showLoginBrand(result);
            }
        } catch {
            // 文档跳转或窗口关闭会结束旧文档中的监听。
        }
    };

    /** 合并连续的布局更新，并在主文档切换后重新应用当前状态。 */
    const updateSidebar = () => {
        const version = documentVersion;
        sidebarUpdate = sidebarUpdate
            .then(async () => {
                if (
                    contents.isDestroyed() ||
                    version !== documentVersion ||
                    !isPlatformPage(contents.getURL(), origin)
                )
                    return;
                if (sidebarCollapsed && !sidebarCssKey) {
                    const key = await contents.insertCSS(sidebarStyle, { cssOrigin: "user" });
                    if (version === documentVersion) sidebarCssKey = key;
                } else if (!sidebarCollapsed && sidebarCssKey) {
                    await contents.removeInsertedCSS(sidebarCssKey);
                    if (version === documentVersion) sidebarCssKey = undefined;
                }
            })
            .catch(() => undefined);
        return sidebarUpdate;
    };
    contents.on("did-navigate", () => {
        documentVersion++;
        sidebarCssKey = undefined;
    });
    contents.on("did-finish-load", () => {
        void updateSidebar();
        void watchLoginLayout();
    });

    const isLocalTitlebar = (event: IpcMainInvokeEvent) =>
        event.senderFrame === chrome.mainFrame && event.senderFrame?.url === titlebarUrl;
    chrome.on("will-navigate", (event) => event.preventDefault());
    chrome.on("will-redirect", (event) => event.preventDefault());
    chrome.setWindowOpenHandler(() => ({ action: "deny" }));
    chrome.once("did-finish-load", () => {
        titlebarReady = true;
        showLoginBrand(loginView);
    });
    chrome.ipc.handle("desktop:titlebar:menu", (event, id: unknown, x: unknown) => {
        if (
            !isLocalTitlebar(event) ||
            typeof id !== "string" ||
            typeof x !== "number" ||
            !Number.isInteger(x) ||
            x < 0 ||
            x > 400
        )
            return;

        const submenu = Menu.getApplicationMenu()?.getMenuItemById(id)?.submenu;
        if (!submenu) return;
        contents.focus();
        submenu.popup({ window, x, y: titlebarContentOffset });
    });
    chrome.ipc.handle("desktop:titlebar:sidebar", async (event) => {
        if (!isLocalTitlebar(event)) return;
        sidebarCollapsed = !sidebarCollapsed;
        await updateSidebar();
        return sidebarCollapsed;
    });
    view.webContents.on("page-title-updated", (_event, pageTitle) => window.setTitle(pageTitle));
    void chrome.loadURL(titlebarUrl).catch(() => {
        if (!window.isDestroyed()) dialog.showErrorBox(title, "无法打开桌面顶栏。");
    });
    return view.webContents;
}

/** 只加载当前 Origin，断线不创建新 Run，也不隐式取消旧 Run。 */
function openPlatform(): void {
    transitioning = false;
    if (!currentOrigin) return openSettings();
    if (platformWindow && !platformWindow.isDestroyed()) {
        platformWindow.show();
        platformWindow.focus();
        return;
    }
    const origin = currentOrigin;
    const partition = `persist:platform-${createHash("sha256").update(origin).digest("hex")}`;
    const ses = session.fromPartition(partition);
    currentSession = ses;
    configureSession(ses, origin);
    const window = new BrowserWindow({
        title,
        width: 1280,
        height: 860,
        minWidth: 800,
        minHeight: 600,
        icon: fileURLToPath(new URL("../assets/icon.png", import.meta.url)),
        backgroundColor: "#f5f8fc",
        ...(compactTitlebar && {
            titleBarStyle: "hidden",
            accentColor: "#c8cdd4",
            hasShadow: true,
            titleBarOverlay: { height: titlebarHeight, color: "#eef3fa", symbolColor: "#283d58" },
        }),
        webPreferences: compactTitlebar
            ? {
                  ...securePreferences,
                  preload: fileURLToPath(new URL("./titlebar-preload.cjs", import.meta.url)),
              }
            : { ...securePreferences, session: ses },
    });
    platformWindow = window;
    const contents = attachPlatformView(window, ses, origin);
    platformContents = contents;
    let loadTimer: ReturnType<typeof setTimeout> | undefined;
    window.on("closed", () => {
        clearTimeout(loadTimer);
        if (platformWindow === window) {
            platformWindow = undefined;
            platformContents = undefined;
        }
    });
    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.on("will-navigate", (event, url) => {
        if (!isPlatformPage(url, origin)) {
            event.preventDefault();
            void openExternal(url);
        }
    });
    contents.on("will-frame-navigate", (event) => {
        if (!event.isMainFrame && !isPlatformPage(event.url, origin)) event.preventDefault();
    });
    contents.on("will-redirect", (event, url) => {
        if (!isPlatformPage(url, origin)) event.preventDefault();
    });
    contents.setWindowOpenHandler((details) => {
        if (!details.postBody) {
            if (isPlatformPage(details.url, origin)) {
                void contents.loadURL(details.url).catch(() => showFailure(window, contents));
            } else {
                void openExternal(details.url);
            }
        }
        return { action: "deny" };
    });
    contents.on("did-fail-load", (_event, code, _description, _url, mainFrame) => {
        if (mainFrame && code !== -3) {
            clearTimeout(loadTimer);
            showFailure(window, contents);
        }
    });
    contents.on("render-process-gone", () => showFailure(window, contents));
    contents.on("did-finish-load", () => {
        if (!window.isDestroyed() && isPlatformPage(contents.getURL(), origin))
            clearTimeout(loadTimer);
    });
    contents.on("did-navigate", (_event, url, status) => {
        if (isPlatformPage(url, origin) && status >= 400) {
            clearTimeout(loadTimer);
            showFailure(window, contents);
        }
    });
    const loading =
        '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><title>正在连接平台</title><body style="font:16px system-ui;padding:64px;color:#334155"><h1>正在连接平台…</h1><p>请稍候。可通过应用菜单修改平台连接设置。</p></body>';
    void contents
        .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(loading)}`)
        .then(async () => {
            loadTimer = setTimeout(() => showFailure(window, contents), 25_000);
            await contents.loadURL(`${origin}/assistant`);
        })
        .catch(() => showFailure(window, contents));
}

/** 配置窗口独占最小 preload，不能导航至远程网页或创建新窗口。 */
function openSettings(): void {
    if (settingsWindow && !settingsWindow.isDestroyed()) {
        settingsWindow.show();
        settingsWindow.focus();
        return;
    }
    const window = new BrowserWindow({
        title: "平台连接设置",
        width: 680,
        height: 540,
        resizable: false,
        webPreferences: {
            ...securePreferences,
            preload: fileURLToPath(new URL("./settings-preload.cjs", import.meta.url)),
        },
    });
    settingsWindow = window;
    window.on("closed", () => {
        if (settingsWindow === window) settingsWindow = undefined;
    });
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.webContents.on("will-redirect", (event) => event.preventDefault());
    window.webContents.on("will-attach-webview", (event) => event.preventDefault());
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    void window
        .loadURL(settingsUrl)
        .catch(() => dialog.showErrorBox(title, "无法打开本机配置页。"));
}

/** 设置写入串行化；站点切换清理失败时不静默进入新身份。 */
async function saveOrigin(
    event: IpcMainInvokeEvent,
    input: unknown,
    allowLocalHttp: unknown,
): Promise<void> {
    requireSettings(event);
    if (saving) throw new Error("Settings busy.");
    if (typeof allowLocalHttp !== "boolean") throw new Error("Invalid local HTTP option.");
    const origin = platformOrigin(input, allowLocalHttp);
    saving = true;
    try {
        if (currentOrigin && currentOrigin !== origin) {
            const result = await dialog.showMessageBox(settingsWindow!, {
                type: "question",
                title,
                message: "更换平台并清除旧平台的本机登录状态？",
                detail: "未发送草稿会丢失。此操作不删除平台数据，也不取消服务端任务。",
                buttons: ["取消", "更换平台"],
                defaultId: 0,
                cancelId: 0,
            });
            if (result.response !== 1) throw new Error("Cancelled.");
            await clearCurrent();
        }
        const path = join(app.getPath("userData"), "connection.json");
        await writeFile(`${path}.tmp`, JSON.stringify({ origin, allowLocalHttp }), { mode: 0o600 });
        await rename(`${path}.tmp`, path);
        currentOrigin = origin;
        currentAllowLocalHttp = allowLocalHttp;
        openPlatform();
    } finally {
        saving = false;
    }
}

/** 原生菜单不依赖远程页面，失败时仍能配置或重连。 */
function installMenu(): void {
    const about = {
        label: "关于企业智能助手",
        click: () => {
            void dialog.showMessageBox({
                title,
                message: title,
                detail: `客户端 ${app.getVersion()}\n首版采用手动下载安装更新。`,
            });
        },
    };
    Menu.setApplicationMenu(
        Menu.buildFromTemplate([
            {
                id: "file",
                label: compactTitlebar ? "文件" : title,
                submenu: [
                    ...(compactTitlebar ? [] : [about]),
                    { label: "平台连接设置…", click: openSettings },
                    {
                        label: "重新连接",
                        click: () => {
                            transitioning = true;
                            platformWindow?.destroy();
                            platformWindow = undefined;
                            openPlatform();
                        },
                    },
                    {
                        label: "清除本机登录状态…",
                        click: () => {
                            void (async () => {
                                const result = await dialog.showMessageBox({
                                    title,
                                    type: "question",
                                    message: "清除当前平台的本机登录状态？",
                                    buttons: ["取消", "清除"],
                                    cancelId: 0,
                                });
                                if (result.response === 1) {
                                    await clearCurrent();
                                    openPlatform();
                                }
                            })().catch(() => {
                                openSettings();
                                dialog.showErrorBox(title, "清理未完成，请重试。");
                            });
                        },
                    },
                    { type: "separator" },
                    { role: "quit", label: "退出" },
                ],
            },
            {
                id: "edit",
                label: "编辑",
                submenu: [
                    { role: "undo" },
                    { role: "redo" },
                    { type: "separator" },
                    { role: "cut" },
                    { role: "copy" },
                    { role: "paste" },
                    { role: "selectAll" },
                ],
            },
            { id: "window", label: "窗口", submenu: [{ role: "minimize" }, { role: "zoom" }] },
            ...(compactTitlebar ? [{ id: "help", label: "帮助", submenu: [about] }] : []),
        ]),
    );
}

if (!app.requestSingleInstanceLock()) {
    app.quit();
} else {
    app.on("second-instance", () => {
        if (settingsWindow) openSettings();
        else openPlatform();
    });
    app.on("before-quit", () => {
        quitting = true;
    });
    app.on("window-all-closed", () => {
        if (!transitioning && (process.platform !== "darwin" || quitting)) app.quit();
    });
    app.on("activate", () => {
        if (!quitting && BrowserWindow.getAllWindows().length === 0) openPlatform();
    });
    void app
        .whenReady()
        .then(async () => {
            currentOrigin =
                !app.isPackaged && process.env["ASSISTANT_DESKTOP_URL"]
                    ? platformOrigin(process.env["ASSISTANT_DESKTOP_URL"], true)
                    : await readOrigin();
            if (!app.isPackaged && process.env["ASSISTANT_DESKTOP_URL"])
                currentAllowLocalHttp = currentOrigin?.startsWith("http:") === true;
            ipcMain.handle("desktop:settings:read", (event) => {
                requireSettings(event);
                return { origin: currentOrigin ?? "", allowLocalHttp: currentAllowLocalHttp };
            });
            ipcMain.handle("desktop:settings:save", saveOrigin);
            installMenu();
            openPlatform();
        })
        .catch(() => {
            dialog.showErrorBox(title, "应用启动失败，请检查配置后重试。");
            app.quit();
        });
}
