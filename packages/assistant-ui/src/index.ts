/** 集中导出当前模块的公共 API。 */

export { AssistantViewRenderer } from "./view/AssistantViewRenderer.js";
export { AssistantBrandIcon } from "./AssistantBrandIcon.js";
export { Button as AssistantButton } from "./components/ui/button.js";
export { Input as AssistantInput } from "./components/ui/input.js";
export {
    InputGroup,
    InputGroupAddon,
    InputGroupButton,
    InputGroupInput,
} from "./components/ui/input-group.js";
export { ChatComposer } from "./chat/composer/ChatComposer.js";
export { ChatWorkspace, type SelectedBusinessObject } from "./chat/ChatWorkspace.js";
export { SessionActionDialog, type SessionAction } from "./chat/sessions/SessionActionDialog.js";
export { EvidencePanel } from "./evidence/EvidencePanel.js";
export { ExecutionTimeline } from "./execution/ExecutionTimeline.js";
export { MessageList } from "./chat/messages/MessageList.js";
export { SafeContent } from "./view/SafeContent.js";
export { chatReducer, initialChatState } from "./chat/state/store.js";
export type {
    ApprovalRequest,
    ChatMessage,
    ChatState,
    PublicExecutionStep,
} from "./chat/state/types.js";
export {
    ASSISTANT_OVERLAY_Z_INDEX,
    DEFAULT_ASSISTANT_COLOR_PRIMARY,
    resolveAssistantColorPrimary,
    type AssistantColorTheme,
} from "./theme/theme.js";
export { AssistantXProvider } from "./theme/AssistantXProvider.js";
