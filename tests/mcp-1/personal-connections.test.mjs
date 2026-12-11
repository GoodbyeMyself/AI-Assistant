/** 验证退役入口拒绝管理操作，普通账号不能自行发现或批准平台连接。 */
import test from "node:test";
import assert from "node:assert/strict";
import { McpConnectionService } from "../../apps/agent-server/dist/modules/mcp/connection-service.js";
import { MemoryMcpConnectionRepository } from "../../apps/agent-server/dist/modules/mcp/connection-repository.js";
import { createApiHandler } from "../../apps/agent-server/dist/http/api.js";

const user = {
    id: "alice",
    tenantId: "platform:test",
    displayName: "Alice",
    authorizationRef: "platform-account:test",
    permissionScopes: [],
    authorizedObjectIds: [],
};

test("retired personal APIs return 410 and ordinary accounts cannot manage platform connections", async () => {
    const management = new McpConnectionService(
        new MemoryMcpConnectionRepository(),
        {},
        () => undefined,
    );
    await management.initialize();
    const handler = createApiHandler({
        identity: { authenticate: async () => user },
        service: {},
        mcpManagement: management,
        accounts: { authenticate: async () => user },
    });
    for (const suffix of [
        "",
        "/target",
        "/target/test",
        "/target/approval",
        "/target/skills-test",
        "/target/skills-approval",
    ])
        for (const method of ["GET", "POST", "PUT", "DELETE"]) {
            const response = await handler(
                new Request("http://localhost/api/v1/mcp/personal/connections" + suffix, {
                    method,
                }),
            );
            assert.equal(response.status, 410);
        }
    for (const method of ["GET", "PUT"]) {
        const response = await handler(
            new Request("http://localhost/api/v1/auth/mcp-connections/target/provider", { method }),
        );
        assert.equal(response.status, 410);
    }
    assert.throws(() => management.list(user), { code: "FORBIDDEN" });
    await assert.rejects(management.test("target", { revision: 0 }, user), { code: "FORBIDDEN" });
    await assert.rejects(management.approve("target", {}, user), { code: "FORBIDDEN" });
});
