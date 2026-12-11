/**
 * API 路径索引（非完整 operation/schema 定义）。
 *
 * 用于契约测试与文档生成器的「面清单」；request/response 细节以本包 Zod schema 与
 * apps/agent-server 路由实现为准。
 */
export const openApiDocument = {
    openapi: "3.1.0",
    info: { title: "Enterprise AI Assistant API", version: "1.0.0-m3" },
    paths: {
        "/api/v1/mcp/protection-audit": {
            get: {
                summary:
                    "Tenant administrator reads a selected MCP audit source using its normal authenticated credential; optional serverId selects an enabled connection",
            },
        },
        "/api/v1/models/personal/configuration": {
            get: { summary: "Read own personal model configuration" },
            post: { summary: "Create own personal model" },
        },
        "/api/v1/models/personal/configuration/{id}": {
            put: { summary: "Update own personal model" },
        },
        "/api/v1/models/personal/configuration/{id}/test": {
            post: { summary: "Test own model under existing admission and budget controls" },
        },
        "/api/v1/embed/web-tickets": {
            post: { summary: "Create an approved-origin host login handoff" },
        },
        "/api/v1/auth/host-handoff": {
            post: {
                summary:
                    "Direct host login; inspect conflicts, explicitly switch or optionally link an existing local account",
            },
        },
        "/api/v1/auth/host-identity": { get: {}, delete: {} },
        "/api/v1/security/configuration": { get: {}, put: {} },
        "/api/v1/security/status": { get: {} },
        "/api/v1/trace-operations/policy": { get: {} },
        "/api/v1/trace-operations/metrics": { get: {} },
        "/api/v1/trace-operations/alerts": { get: {} },
        "/api/v1/trace-operations/alerts/{id}/ack": { post: {} },
        "/api/v1/trace-operations/evaluate": { post: {} },
        "/api/v1/trace-operations/archives": { get: {}, post: {} },
        "/api/v1/trace-operations/archives/{id}/document": { get: {} },
        "/api/v1/trace-operations/archives/{id}/purge": { post: {} },
        "/api/v1/trace-operations/archives/{id}/rotate": { post: {} },
        "/api/v1/trace-operations/keys": { get: {} },
        "/api/v1/trace-operations/keys/preview": { post: {} },
        "/api/v1/trace-operations/keys/{id}/execute": { post: {} },
        "/api/v1/run-evaluation": {
            get: { summary: "List or read current-tenant manual evaluation data" },
            post: { summary: "Create, publish, close or record a manual evaluation" },
        },
        "/api/v1/run-traces/policy": {
            get: { summary: "Deployment retention policy and current governance permissions" },
        },
        "/api/v1/run-traces/retention/preview": {
            post: { summary: "Prepare an actor-bound bounded cleanup plan" },
        },
        "/api/v1/run-traces/retention/{id}/execute": {
            post: { summary: "Confirm the exact cleanup plan and expire bodies transactionally" },
        },
        "/api/v1/run-traces/{id}/export": {
            post: { summary: "Audited bounded JSON trace export" },
        },
        "/api/v1/run-traces": {
            get: {
                summary: "Authorized run trace summaries",
                parameters: [
                    {
                        in: "query",
                        name: "includeTotal",
                        schema: { type: "string", enum: ["true"] },
                        description:
                            "Include the total matching the same access and session filters",
                    },
                ],
            },
        },
        "/api/v1/run-traces/{id}": { get: { summary: "Paginated execution steps without bodies" } },
        "/api/v1/run-traces/{id}/spans/{spanId}/input": {
            get: { summary: "Audited privileged access to encrypted input snapshot" },
        },
        "/api/v1/run-traces/{id}/spans/{spanId}/output": {
            get: { summary: "Audited privileged access to encrypted output snapshot" },
        },
        "/api/v1/attachments/policy": {
            get: { summary: "Server enforced attachment selection policy" },
        },
        "/api/v1/sessions/{id}/attachments": {
            post: { summary: "Stream a document and prepare bounded safe text" },
        },
        "/api/v1/sessions/{id}/attachments/{attachmentId}": { get: {}, delete: {} },
        "/api/v1/sessions/{id}/attachments/{attachmentId}/content": {
            get: { summary: "Download an owned document" },
        },
        "/api/v1/sessions/{id}/attachments/{attachmentId}/text": {
            get: { summary: "Read authorized document sections" },
        },
        "/api/v1/ag-ui": { post: { summary: "Run an agent using AG-UI 1.0 input and SSE events" } },
        "/api/v1/context/snapshots": { post: { summary: "Create an authorized context snapshot" } },
        "/api/v1/sessions": {
            get: { summary: "List owned sessions" },
            post: { summary: "Create session" },
        },
        "/api/v1/sessions/page": {
            get: {
                summary: "Read owned active sidebar sessions, newest first",
                parameters: [
                    {
                        name: "limit",
                        in: "query",
                        schema: { type: "integer", minimum: 1, maximum: 20, default: 20 },
                    },
                    {
                        name: "before",
                        in: "query",
                        schema: { type: "string", maxLength: 512 },
                        description: "Opaque nextCursor from the previous page",
                    },
                ],
            },
        },
        "/api/v1/me/memory-settings": { get: {}, patch: {} },
        "/api/v1/me/memories": { get: {}, post: {} },
        "/api/v1/me/memories/{id}": { patch: {}, delete: {} },
        "/api/v1/me/history-search": { get: {} },
        "/api/v1/me/history-search/{id}": { get: {} },
        "/api/v1/sessions/{id}": { get: {}, patch: {}, delete: {} },
        "/api/v1/sessions/{id}/messages": { get: {} },
        "/api/v1/sessions/{id}/runs": { post: { summary: "Create an idempotent run" } },
        "/api/v1/runs/{id}": { get: {} },
        "/api/v1/runs/{id}/events": { get: { summary: "Read or replay SSE events" } },
        "/api/v1/runs/{id}/ag-ui/events": {
            get: { summary: "Read or replay the AG-UI 1.0 event projection" },
        },
        "/api/v1/runs/{id}/cancel": { post: {} },
        "/api/v1/runs/{id}/resume": {
            post: { summary: "Resolve an AG-UI interrupt and continue the governed run" },
        },
        "/api/v1/evidence/{referenceId}": {
            get: { summary: "Resolve evidence after authorization" },
        },
        "/api/v1/models/configuration": {
            get: { summary: "Administrator model configuration without credentials" },
            post: { summary: "Create encrypted model configuration" },
        },
        "/api/v1/models/provider-credentials": {
            post: { summary: "Save an encrypted regional provider credential as an administrator" },
        },
        "/api/v1/integrations": {
            get: {
                summary: "List signed, installed and available integrations for administrators",
            },
            post: {
                summary:
                    "Install, upgrade, uninstall or configure a tool action for administrators",
            },
        },
        "/api/v1/integrations/extensions/{id}/callback": {
            post: {
                summary: "Submit an authenticated internal extension callback to an owned session",
            },
        },
        "/api/v1/models/personal/provider-credentials": {
            post: { summary: "Save a regional provider credential for the current user's models" },
        },
        "/api/v1/models/configuration/{id}": { put: { summary: "Update model configuration" } },
        "/api/v1/models/configuration/{id}/test": {
            post: { summary: "Test model connectivity and tool calling" },
        },
        "/api/v1/usage/tokens": {
            get: {
                summary:
                    "Actual provider token usage; tenant admin or self scope, date/model/user filters",
            },
        },
        "/api/v1/models": { get: { summary: "List safe model metadata for this deployment" } },
        "/api/v1/auth/mcp-connections": {
            get: {
                summary:
                    "List only the current platform user's connection bindings; no credentials",
            },
        },
        "/api/v1/auth/mcp-connections/{id}": {
            post: {
                summary:
                    "Bind approved business login cookie or access token; verify identity and MCP handshake",
            },
            delete: { summary: "Delete the current user's credential and revoke future use" },
        },
        "/api/v1/auth/mcp-connections/{id}/provider": {
            get: {
                summary:
                    "Platform account administrator reads approved identity verifier configuration",
            },
            put: {
                summary:
                    "Configure target-bound verifier and login metadata; no user passwords or tokens",
            },
        },
        "/api/v1/auth/config": {
            get: { summary: "Public platform account availability, no credentials" },
        },
        "/api/v1/auth/login": {
            post: {
                summary:
                    "Platform password login; approved Origin and X-Platform-Request: 1 required; sets HttpOnly session cookie",
            },
        },
        "/api/v1/auth/logout": {
            post: { summary: "Revoke current platform session and clear cookie" },
        },
        "/api/v1/auth/session": {
            get: {
                summary: "Current platform account only; never falls back to business identity",
            },
        },
        "/api/v1/auth/password": {
            post: {
                summary:
                    "Change own password after current-password verification; revoke all sessions",
            },
        },
        "/api/v1/auth/users": {
            get: { summary: "Platform-account administrator lists safe account metadata" },
            post: { summary: "Platform-account administrator creates user or administrator" },
        },
        "/api/v1/auth/users/{id}": {
            patch: { summary: "Enable or disable another account and revoke its sessions" },
        },
        "/api/v1/auth/users/{id}/password": {
            post: {
                summary:
                    "Platform-account administrator resets another account password and revokes sessions",
            },
        },
        "/api/v1/identity": {
            get: {
                summary:
                    "Return the authenticated display identity and platform admin flag without credentials",
            },
        },
        "/api/v1/mcp/servers": { get: { summary: "List configured MCP server status" } },
        "/api/v1/mcp/tools": { get: { summary: "List approved MCP tools" } },
        "/api/v1/mcp/connections": {
            get: { summary: "Administrator connection registry" },
            post: { summary: "Save a disabled MCP connection" },
        },
        "/api/v1/mcp/personal/connections": {
            get: { summary: "Retired (410): personal MCP connections are administrator-managed" },
            post: { summary: "Retired (410): returns a controlled retirement error" },
        },
        "/api/v1/mcp/personal/connections/{id}": {
            put: { summary: "Retired (410): use the platform-managed connection registry" },
            delete: { summary: "Retired (410): use the platform-managed connection registry" },
        },
        "/api/v1/mcp/personal/connections/{id}/test": {
            post: { summary: "Retired (410): discovery happens through platform credentials" },
        },
        "/api/v1/mcp/personal/connections/{id}/approval": {
            post: { summary: "Retired (410): tool approval is platform-admin only" },
        },
        "/api/v1/mcp/personal/connections/{id}/state": {
            post: { summary: "Retired (410): connection state is platform-admin only" },
        },
        "/api/v1/mcp/connections/{id}": {
            put: { summary: "Edit MCP connection" },
            delete: { summary: "Remove MCP connection, preserving business data" },
        },
        "/api/v1/mcp/connections/{id}/test": {
            post: {
                summary: "Test connection and discover candidate tools without executing them",
            },
        },
        "/api/v1/mcp/connections/{id}/approval": {
            post: {
                summary:
                    "Approve an explicit tool subset, optionally appending to existing approvals",
            },
            delete: { summary: "Revoke one approved tool by name" },
        },
        "/api/v1/mcp/connections/{id}/state": { post: { summary: "Enable or disable connection" } },
        "/api/v1/mcp/connections/{id}/skills-test": {
            post: {
                summary:
                    "Review bounded MCP Skill documents without granting approval (administrator)",
            },
        },
        "/api/v1/mcp/connections/{id}/skills-approval": {
            post: {
                summary:
                    "Approve reviewed MCP Skill selection with revision and digest binding (administrator)",
            },
            delete: {
                summary: "Revoke MCP Skill approval without changing tool approval (administrator)",
            },
        },
        "/api/v1/platform/extensions": {
            get: { summary: "List approved Platform Extensions for administrators" },
        },
    },
} as const;
