// 真实 Electron 隔离夹具，只使用本机测试页面和临时用户目录。
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { app, BrowserWindow, dialog, Menu, WebContentsView } from "electron";

app.setPath("userData", process.env["DESKTOP_TEST_DATA"]);
app.on("browser-window-created", (_event, window) => window.hide());
// 所有原生确认仅在本测试进程注入，不进入生产代码。
dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
dialog.showErrorBox = (_title, content) => {
    throw new Error(content);
};

/** 等待可观察状态，失败时有限超时，不依赖固定长休眠。 */
async function waitFor(read) {
    const end = Date.now() + 15_000;
    while (Date.now() < end) {
        const result = await read();
        if (result) return result;
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("Electron fixture state timed out.");
}

/** 查找各平台当前用于显示业务页面的 WebContents。 */
function findPlatformWindow(matchesUrl) {
    for (const window of BrowserWindow.getAllWindows()) {
        const child = window.contentView.children.find(
            (view) => view instanceof WebContentsView && matchesUrl(view.webContents.getURL()),
        );
        if (matchesUrl(window.webContents.getURL()))
            return { window, webContents: window.webContents };
        if (child) return { window, webContents: child.webContents, view: child };
    }
}

async function run() {
    try {
        await import("../../apps/assistant-desktop/dist/main.js");
        await app.whenReady();
        const settings = await waitFor(() =>
            BrowserWindow.getAllWindows().find((w) =>
                w.webContents.getURL().endsWith("settings.html"),
            ),
        );
        await waitFor(() =>
            settings.webContents
                .executeJavaScript("typeof window.desktopSettings === 'object'")
                .catch(() => false),
        );
        assert.deepEqual(
            await settings.webContents.executeJavaScript("window.desktopSettings.read()"),
            { origin: "", allowLocalHttp: false },
        );
        assert.equal(
            await settings.webContents.executeJavaScript(
                "document.querySelector('#local-http').checked",
            ),
            false,
        );
        await assert.rejects(
            settings.webContents.executeJavaScript(
                `window.desktopSettings.save(${JSON.stringify(process.env["DESKTOP_TEST_ORIGIN"])}, false)`,
            ),
        );
        // Windows 的隐藏窗口可能没有可捕获的画面，实机视觉检查单列。
        if (process.platform !== "win32") {
            await writeFile(
                process.env["DESKTOP_TEST_SCREENSHOT"],
                (await settings.webContents.capturePage()).toPNG(),
            );
        }
        await settings.webContents.executeJavaScript(
            `window.desktopSettings.save(${JSON.stringify(process.env["DESKTOP_TEST_ORIGIN"])}, true)`,
        );
        const platform = await waitFor(() =>
            findPlatformWindow((url) => url.endsWith("/assistant")),
        );
        await waitFor(() =>
            platform.webContents
                .executeJavaScript("document.title === 'Desktop fixture'")
                .catch(() => false),
        );
        const preferences = platform.webContents.getLastWebPreferences();
        assert.equal(preferences.nodeIntegration, false);
        assert.equal(preferences.contextIsolation, true);
        assert.equal(preferences.sandbox, true);
        assert.equal(Boolean(preferences.preload), false);
        assert.equal(
            await platform.webContents.executeJavaScript(
                "typeof require + ':' + typeof window.desktopSettings",
            ),
            "undefined:undefined",
        );
        if (process.platform === "win32") {
            const { window, view } = platform;
            assert.equal(view.getBounds().y, 37);
            assert.equal(view.getBounds().height, window.getContentSize()[1] - 37);
            assert.equal(window.isMenuBarVisible(), false);
            await waitFor(() =>
                window.webContents
                    .executeJavaScript("document.body && !document.body.hasAttribute('data-login')")
                    .catch(() => false),
            );
            const loginMode = "document.body.hasAttribute('data-login')";
            await platform.webContents.executeJavaScript(`(() => {
                const login = document.createElement('div');
                login.className = 'platform-login';
                login.innerHTML = '<header class="platform-login-header">Brand</header>';
                document.body.append(login);
            })()`);
            await waitFor(() => window.webContents.executeJavaScript(loginMode));
            assert.deepEqual(
                await window.webContents.executeJavaScript(`(() => {
                    const header = document.querySelector('header');
                    const name = document.querySelector('.brand-wordmark');
                    const wordmark = name.getBoundingClientRect();
                    const description = getComputedStyle(document.querySelector('.brand-description'));
                    return [header.offsetHeight, getComputedStyle(header).borderBottomWidth, name.naturalWidth, name.alt, wordmark.width, wordmark.height, description.fontSize, description.fontWeight, description.color];
                })()`),
                [37, "1px", 408, "Copilot AI", 98, 10, "11px", "400", "rgb(102, 115, 132)"],
            );
            assert.equal(
                await platform.webContents.executeJavaScript(
                    "getComputedStyle(document.querySelector('.platform-login-header')).display",
                ),
                "none",
            );
            assert.equal(
                await window.webContents.executeJavaScript(
                    "getComputedStyle(document.querySelector('#workspace-controls')).display",
                ),
                "none",
            );
            await platform.webContents.executeJavaScript(
                "document.querySelector('.platform-login').remove()",
            );
            await waitFor(async () => !(await window.webContents.executeJavaScript(loginMode)));
            for (const id of ["file", "edit", "window", "help"]) {
                const submenu = Menu.getApplicationMenu().getMenuItemById(id).submenu;
                const popup = submenu.popup;
                let menuWindow;
                submenu.popup = ({ window: owner }) => {
                    menuWindow = owner;
                };
                try {
                    await window.webContents.executeJavaScript(
                        `document.querySelector('[data-menu="${id}"]').click()`,
                    );
                    await waitFor(() => menuWindow === window);
                } finally {
                    submenu.popup = popup;
                }
            }

            assert.deepEqual(
                await window.webContents.executeJavaScript(`(() => {
                    const icon = document.querySelector('.sidebar-icon').getBoundingClientRect();
                    const menu = document.querySelector('[data-menu="file"]').getBoundingClientRect();
                    return [icon.left + icon.width / 2, menu.left];
                })()`),
                [26, 70],
            );

            const clickSidebar = "document.querySelector('#sidebar-toggle').click()";
            const sidebarHidden =
                "getComputedStyle(document.querySelector('.assistant-conversations')).display === 'none'";
            await window.webContents.executeJavaScript(clickSidebar);
            await waitFor(() => platform.webContents.executeJavaScript(sidebarHidden));
            await waitFor(() =>
                window.webContents.executeJavaScript(
                    "document.querySelector('#sidebar-toggle').getAttribute('aria-expanded') === 'false'",
                ),
            );
            await platform.webContents.loadURL(platform.webContents.getURL());
            await waitFor(() => platform.webContents.executeJavaScript(sidebarHidden));
            await window.webContents.executeJavaScript(clickSidebar);
            await waitFor(
                async () => !(await platform.webContents.executeJavaScript(sidebarHidden)),
            );
        }
        // 实际页面尝试 file 导航被拦截，原站点仍保持可用。
        await platform.webContents.executeJavaScript(
            "location.href = 'file:///tmp/desktop-forbidden.html'",
        );
        await new Promise((resolve) => setTimeout(resolve, 200));
        assert.equal(
            platform.webContents.getURL(),
            `${process.env["DESKTOP_TEST_ORIGIN"]}/assistant`,
        );
        const saved = JSON.parse(
            await readFile(join(process.env["DESKTOP_TEST_DATA"], "connection.json"), "utf8"),
        );
        assert.deepEqual(saved, {
            origin: process.env["DESKTOP_TEST_ORIGIN"],
            allowLocalHttp: true,
        });
        assert.deepEqual(
            await settings.webContents.executeJavaScript("window.desktopSettings.read()"),
            saved,
        );
        const output = join(process.env["DESKTOP_TEST_DATA"], "fixture.txt");
        const downloaded = new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error("Blob download timed out.")), 10_000);
            platform.webContents.session.prependOnceListener("will-download", (_event, item) => {
                assert.equal(item.getInitiatorOrigin(), process.env["DESKTOP_TEST_ORIGIN"]);
                item.setSavePath(output);
                item.once("done", (_done, state) => {
                    clearTimeout(timer);
                    if (state === "completed") resolve();
                    else reject(new Error(`Download ${state}`));
                });
            });
        });
        await platform.webContents.executeJavaScript(
            "{ const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob(['desktop fixture'])); link.download = 'fixture.txt'; document.body.append(link); link.click(); }",
            true,
        );
        await downloaded;
        assert.equal(await readFile(output, "utf8"), "desktop fixture");
        const oldSession = platform.webContents.session;
        await oldSession.cookies.set({
            url: process.env["DESKTOP_TEST_ORIGIN"],
            name: "fixture",
            value: "test-only",
            httpOnly: true,
        });
        await assert.rejects(
            settings.webContents.executeJavaScript(
                "window.desktopSettings.save('http://intranet', true)",
            ),
        );
        const nextOrigin = process.env["DESKTOP_TEST_ORIGIN"].replace("127.0.0.1", "localhost");
        await settings.webContents.executeJavaScript(
            `window.desktopSettings.save(${JSON.stringify(nextOrigin)}, true)`,
        );
        assert.equal(platform.window.isDestroyed(), true);
        assert.equal(platform.webContents.isDestroyed(), true);
        assert.equal((await oldSession.cookies.get({ name: "fixture" })).length, 0);
        const replacement = await waitFor(() =>
            findPlatformWindow((url) => url === `${nextOrigin}/assistant`),
        );
        await replacement.webContents.loadURL(`${nextOrigin}/broken`).catch(() => undefined);
        await waitFor(() =>
            replacement.webContents
                .executeJavaScript("document.title === '连接失败'")
                .catch(() => false),
        );
        process.stdout.write("DESKTOP_FIXTURE_PASS\n");
        app.exit(0);
    } catch (error) {
        console.error(error);
        app.exit(1);
    }
}

void run();
