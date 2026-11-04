/** 启动按钮模块，负责 src/host 下的实现。 */

import { createAssistantBrandIcon } from "./brand-icon.js";

/** Native launcher component shared by iframe hosts, isolated by the host Shadow DOM. */
export function createAssistantLauncher(channelId: string): HTMLButtonElement {
    const launcher = document.createElement("button");
    launcher.type = "button";
    launcher.className = "assistant-loader-launcher";
    launcher.setAttribute("aria-label", "打开智能助手");
    launcher.setAttribute("aria-expanded", "false");
    launcher.title = "点击打开助手，按住拖动位置";
    const mark = document.createElement("span");
    mark.className = "assistant-loader-mark";
    mark.setAttribute("aria-hidden", "true");
    mark.append(createAssistantBrandIcon());
    const name = document.createElement("span");
    name.className = "assistant-loader-name";
    name.id = `assistant-launcher-name-${channelId}`;
    name.setAttribute("role", "tooltip");
    name.textContent = "Copilot AI";
    launcher.setAttribute("aria-describedby", name.id);
    launcher.append(mark, name);
    return launcher;
}
