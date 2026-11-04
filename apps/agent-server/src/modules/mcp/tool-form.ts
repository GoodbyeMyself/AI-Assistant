/** MCP 连接、账号绑定与调用交互；本文件实现 tool-form.ts。 */

import { interrupt } from "@langchain/langgraph";
import {
    a2uiFormActionSchema,
    a2uiFormInputSchema,
    createA2uiForm,
    validateFormValues,
    type FormValues,
} from "@assistant/contracts";
import type { ApprovedMcpTool } from "@assistant/mcp-client-runtime";
import { McpToolConfirmationCancelled } from "./tool-confirmation.js";

/** The Graph checkpoint owns the surface and input. This does not execute or approve a write. */
export function collectMcpToolForm(
    tool: ApprovedMcpTool,
    initialValues: Record<string, unknown>,
    context: unknown,
    toolCallId: string,
): FormValues {
    const identity = context as
        | { principalId?: string; tenantId?: string; sessionId?: string }
        | undefined;
    if (
        !identity?.principalId ||
        !identity.tenantId ||
        !identity.sessionId ||
        tool.riskLevel !== "write"
    )
        throw new Error("Missing governed form identity.");
    const schema = a2uiFormInputSchema.parse(tool.inputSchema);
    const form = createA2uiForm(
        schema,
        {
            surfaceId: `form:${toolCallId}`,
            serverId: tool.serverId,
            toolName: tool.name,
            schemaDigest: tool.schemaDigest,
        },
        validateFormValues(schema, initialValues, true),
    );
    const result: unknown = interrupt({
        type: "input",
        reason: "a2ui_form",
        toolCallId,
        form,
        message: "请填写业务信息，提交后核对最终操作内容。填写表单不会直接写入业务系统。",
        expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    });
    if (result && typeof result === "object" && "__agui_cancelled__" in result)
        throw new McpToolConfirmationCancelled();
    if (!result || typeof result !== "object" || !("form" in result))
        throw new Error("Missing structured form response.");
    const { action } = a2uiFormActionSchema.parse(result.form);
    if (
        action.surfaceId !== form.surfaceId ||
        action.name !== "submit" ||
        action.sourceComponentId !== "submit"
    )
        throw new Error("The form action does not match this Tool call.");
    return validateFormValues(schema, action.context.values);
}
