/** 嵌入助手与独立 Web 默认主色（Ant Design `colorPrimary`） */
export const DEFAULT_ASSISTANT_COLOR_PRIMARY = "#1677ff";

/** Drawer / Modal / Select 等浮层基准层级，需高于聊天 Sender 底部工具条 */
export const ASSISTANT_OVERLAY_Z_INDEX = 10_000;

export interface AssistantColorTheme {
    colorPrimary?: string;
}

/** 解析主题主色，缺省为 DEFAULT_ASSISTANT_COLOR_PRIMARY。 */
export function resolveAssistantColorPrimary(theme?: AssistantColorTheme): string {
    const value = theme?.colorPrimary?.trim();
    return value && value.length > 0 ? value : DEFAULT_ASSISTANT_COLOR_PRIMARY;
}
