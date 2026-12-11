/**
 * 调试台 editable 页面 Context：对齐平台 RawHostContext 契约，并在解析阶段拦截会导致服务端忽略字段的配置。
 */

import { rawHostContextSchema, type RawHostContext } from "@assistant/context";

export const defaultDevContext: RawHostContext = {
    page: { type: "debug-page", route: "/debug/workspace", title: "本地调试工作区" },
};

/**
 * 校验 JSON 为平台 Context 结构；page/object 缺少 type 或 rawId 时主动报错，避免静默丢字段。
 */
export function parseDevContext(value: unknown): RawHostContext {
    const context = rawHostContextSchema.parse(value);

    if (context.page && !context.page.type) {
        throw new Error(
            "页面 Context 缺少 page.type，服务端会忽略该页面；请填写页面类型，例如 debug-page。",
        );
    }

    if (context.object && (!context.object.type || !context.object.rawId)) {
        throw new Error(
            "对象 Context 需要同时填写 object.type 和 object.rawId，并使用当前用户可访问的真实对象。",
        );
    }

    return context;
}
