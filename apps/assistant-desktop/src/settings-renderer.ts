/** 本地配置表单只传递平台地址，不接触登录凭据。 */
interface SettingsApi {
    read(): Promise<{ origin: string; allowLocalHttp: boolean }>;
    save(origin: string, allowLocalHttp: boolean): Promise<void>;
}

declare global {
    interface Window {
        desktopSettings: SettingsApi;
    }
}

const form = document.querySelector<HTMLFormElement>("form")!;
const input = document.querySelector<HTMLInputElement>("#origin")!;
const localHttp = document.querySelector<HTMLInputElement>("#local-http")!;
const feedback = document.querySelector<HTMLElement>("#feedback")!;
const button = document.querySelector<HTMLButtonElement>("button")!;

void window.desktopSettings
    .read()
    .then((settings) => {
        input.value = settings.origin;
        localHttp.checked = settings.allowLocalHttp;
    })
    .catch(() => {
        feedback.textContent = "读取设置失败，请重启应用后重试。";
    });

form.addEventListener("submit", (event) => {
    event.preventDefault();
    button.disabled = true;
    feedback.textContent = "正在连接…";
    void window.desktopSettings
        .save(input.value, localHttp.checked)
        .then(() => window.close())
        .catch(() => {
            feedback.textContent =
                "保存未完成。HTTP 本机地址需勾选调试选项；其他地址必须使用 HTTPS。";
        })
        .finally(() => {
            button.disabled = false;
        });
});

export {};
