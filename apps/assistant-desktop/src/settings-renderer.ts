/** 本地配置表单只传递平台地址，不接触登录凭据。 */
interface SettingsApi {
    read(): Promise<string>;
    save(origin: string): Promise<void>;
}

declare global {
    interface Window {
        desktopSettings: SettingsApi;
    }
}

const form = document.querySelector<HTMLFormElement>("form")!;
const input = document.querySelector<HTMLInputElement>("input")!;
const feedback = document.querySelector<HTMLElement>("#feedback")!;
const button = document.querySelector<HTMLButtonElement>("button")!;

void window.desktopSettings
    .read()
    .then((origin) => {
        input.value = origin;
    })
    .catch(() => {
        feedback.textContent = "读取设置失败，请重启应用后重试。";
    });

form.addEventListener("submit", (event) => {
    event.preventDefault();
    button.disabled = true;
    feedback.textContent = "正在连接…";
    void window.desktopSettings
        .save(input.value)
        .then(() => window.close())
        .catch(() => {
            feedback.textContent = "保存未完成。请检查 HTTPS 平台地址，或稍后重试。";
        })
        .finally(() => {
            button.disabled = false;
        });
});

export {};
