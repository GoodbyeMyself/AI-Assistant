/** Iconfont 项目 5257212 的操作图标，由共享 UI 样式同源加载。 */

const glyphs = {
    overview: "\ue694",
    more: "\ue9bd",
    extensions: "\ue871",
    security: "\ue621",
    redaction: "\ue602",
    operations: "\ue6af",
    feedback: "\ue631",
    history: "\ue65c",
    logout: "\ue601",
    help: "\ue600",
    tip: "\ue648",
    warning: "\ue616",
    user: "\ue64a",
    chat: "\u{100d9}",
    settings: "\ue639",
    refresh: "\ue611",
    archive: "\ue6dd",
    quota: "\ue617",
    mcp: "\ue707",
} as const;

/** 在图标槽位中继承原字号与颜色，无障碍名称由外层控件提供。 */
export function IconFont({ name, className }: { name: keyof typeof glyphs; className?: string }) {
    return (
        <span
            className={
                className ? `anticon assistant-iconfont ${className}` : "anticon assistant-iconfont"
            }
            data-icon={name}
            aria-hidden="true"
        >
            <span className="assistant-iconfont-glyph">{glyphs[name]}</span>
        </span>
    );
}
