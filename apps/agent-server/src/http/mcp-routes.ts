/** MCP 管理发现、审批与脱敏审计 HTTP 路由。 */
import type { VerifiedPrincipal } from "@assistant/context";
import type { ApiHandlerOptions } from "./api-options.js";
import { body, json } from "./http-support.js";
import { ServiceError } from "../shared/errors.js";

/** 处理匹配的功能请求；未匹配时交回入口，异常由入口统一转换。 */
export async function handleMcpRoutes(
    request: Request,
    url: URL,
    principal: VerifiedPrincipal,
    options: ApiHandlerOptions,
): Promise<Response | undefined> {
    if (
        options.mcpManagement &&
        url.pathname === "/api/v1/mcp/protection-audit/sources" &&
        request.method === "GET"
    ) {
        return json({ items: await options.mcpManagement.protectionAuditSources(principal) }, 200, {
            "cache-control": "no-store",
        });
    }
    const auditRetry =
        /^\/api\/v1\/mcp\/protection-audit\/sources\/([a-z0-9][a-z0-9._-]{1,63})\/retry$/.exec(
            url.pathname,
        );
    if (options.mcpManagement && auditRetry?.[1] && request.method === "POST") {
        return json(
            await options.mcpManagement.retryProtectionAuditSource(
                auditRetry[1],
                principal,
                request.body ? await body(request) : undefined,
            ),
            202,
            { "cache-control": "no-store" },
        );
    }
    if (
        url.pathname === "/api/v1/mcp/protection-audit" &&
        request.method === "GET" &&
        options.mcpManagement
    ) {
        for (const key of url.searchParams.keys())
            if (url.searchParams.getAll(key).length !== 1)
                throw new ServiceError("INVALID_INPUT", "审计查询参数不能重复。", 400);
        return json(
            await options.mcpManagement.protectionAudit(
                Object.fromEntries(url.searchParams),
                principal,
            ),
            200,
            { "cache-control": "no-store" },
        );
    }
    // 个人自定义 MCP 已退役：入口返回受控提示，旧记录与密文保留但不被读取或加载。
    if (url.pathname.startsWith("/api/v1/mcp/personal/connections"))
        throw new ServiceError(
            "MCP_PERSONAL_RETIRED",
            "个人自定义 MCP 已退役，请由平台管理员登记连接并审批工具。",
            410,
        );
    const mcpManagement = options.mcpManagement;
    const mcpPath = url.pathname;
    if (mcpPath === "/api/v1/mcp/connections" && mcpManagement) {
        if (request.method === "GET")
            return json(mcpManagement.list(principal), 200, {
                "cache-control": "no-store",
            });
        if (request.method === "POST")
            return json(await mcpManagement.save(await body(request), principal), 201);
    }
    const mcpConnectionMatch = mcpPath.match(
        /^\/api\/v1\/mcp\/connections\/([a-z0-9._-]+)(?:\/(test|approval|state|skills-test|skills-approval))?$/,
    );
    if (mcpConnectionMatch && mcpManagement) {
        const id = mcpConnectionMatch[1]!;
        const action = mcpConnectionMatch[2];
        if (action === "skills-test" && request.method === "POST")
            return json(await mcpManagement.testSkills(id, await body(request), principal), 200, {
                "cache-control": "no-store",
            });
        if (action === "skills-approval" && request.method === "POST")
            return json(
                await mcpManagement.approveSkills(id, await body(request), principal),
                200,
                {
                    "cache-control": "no-store",
                },
            );
        if (action === "skills-approval" && request.method === "DELETE")
            return json(await mcpManagement.revokeSkills(id, await body(request), principal), 200, {
                "cache-control": "no-store",
            });
        if (!action && request.method === "PUT")
            return json(await mcpManagement.save(await body(request), principal, id));
        if (!action && request.method === "DELETE")
            return json(await mcpManagement.remove(id, await body(request), principal));
        if (action === "test" && request.method === "POST")
            return json(await mcpManagement.test(id, await body(request), principal), 200, {
                "cache-control": "no-store",
            });
        if (action === "approval" && request.method === "POST")
            return json(await mcpManagement.approve(id, await body(request), principal));
        if (action === "approval" && request.method === "DELETE")
            return json(await mcpManagement.revokeTools(id, await body(request), principal));
        if (action === "state" && request.method === "POST")
            return json(await mcpManagement.setEnabled(id, await body(request), principal));
    }
    return undefined;
}
