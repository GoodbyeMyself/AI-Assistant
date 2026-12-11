/**
 * `@assistant/assistant-ui` 包公共入口。
 * 供嵌入宿主、独立 Web 与 Demo 引用；业务 MCP 能力不在此包导出。
 */

export { AssistantViewRenderer } from "./view/AssistantViewRenderer.js";
export { AssistantBrandIcon } from "./components/AssistantBrandIcon.js";
export { IconFont } from "./components/IconFont.js";

// shadcn 包装；Assistant 前缀便于与宿主 Design System 共存。
export { Button as AssistantButton } from "./components/ui/button.js";
export { Input as AssistantInput } from "./components/ui/input.js";
export {
    InputGroup,
    InputGroupAddon,
    InputGroupButton,
    InputGroupInput,
} from "./components/ui/input-group.js";

// 聊天工作区、消息列表、Evidence 与执行时间线。
export { ChatComposer } from "./chat/composer/ChatComposer.js";
export { ChatWorkspace, type SelectedBusinessObject } from "./chat/ChatWorkspace.js";
export { SessionActionDialog, type SessionAction } from "./chat/sessions/SessionActionDialog.js";
export { EvidencePanel } from "./evidence/EvidencePanel.js";
export { ExecutionTimeline } from "./execution/ExecutionTimeline.js";
export { MessageList } from "./chat/messages/MessageList.js";
export { SafeContent } from "./view/SafeContent.js";

// 与 SSE 共用的 chatReducer；自定义 Shell 可单独引用。
export { chatReducer, initialChatState } from "./chat/state/store.js";
export type {
    ApprovalRequest,
    ChatMessage,
    ChatState,
    PublicExecutionStep,
} from "./chat/state/types.js";

// 品牌色、浮层 z-index 与 Ant Design X Provider。
export {
    ASSISTANT_OVERLAY_Z_INDEX,
    DEFAULT_ASSISTANT_COLOR_PRIMARY,
    resolveAssistantColorPrimary,
    type AssistantColorTheme,
} from "./theme/theme.js";
export { AssistantXProvider } from "./theme/AssistantXProvider.js";

export { OperationFeedback } from "./components/OperationFeedback.js";

export { FloatingNotice } from "./components/FloatingNotice.js";

export { MemorySettingsPanel } from "./chat/memory/MemoryPanels.js";
export { ExpressionPreferencesSettings } from "./chat/ExpressionPreferencesSettings.js";
