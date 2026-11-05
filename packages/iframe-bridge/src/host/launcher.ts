/** Shadow DOM 内浮层助手的圆形启动按钮（与 panel 锚点分离，可拖拽）。 */

import { createAssistantBrandIcon } from "./brand-icon.js";

/** 创建带品牌图标与 tooltip 的启动按钮，channelId 用于无障碍描述关联。 */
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
