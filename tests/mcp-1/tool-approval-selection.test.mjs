/** 跨页批准回归；使用纯选择逻辑，不访问后端或批准真实工具。 */
import assert from "node:assert/strict";
import test from "node:test";
import { toolApprovalNames } from "../../apps/assistant-web/src/pages/mcp/tool-approval-selection.ts";

/** 构造跨三页的发现摘要。 */
function discovered(approved) {
    return Array.from({ length: 22 }, (_, index) => ({
        toolName: `tool-${index + 1}`,
        approved: approved.includes(`tool-${index + 1}`),
    }));
}

test("approving page two and page three retains earlier pages after rediscovery", () => {
    let tools = discovered([]);
    const first = tools.slice(0, 10).map((tool) => tool.toolName);
    let approved = toolApprovalNames(tools, first);
    tools = discovered(approved);
    approved = toolApprovalNames(
        tools,
        tools.slice(10, 20).map((tool) => tool.toolName),
    );
    assert.equal(approved.length, 20);
    assert.ok(first.every((name) => approved.includes(name)));
    tools = discovered(approved);
    approved = toolApprovalNames(
        tools,
        tools.slice(20).map((tool) => tool.toolName),
    );
    assert.equal(approved.length, 22);
});

test("changed or missing approvals are not inherited, and replacement requires explicit mode", () => {
    const tools = discovered(["tool-1", "tool-2"]);
    tools[1].approved = false;
    assert.deepEqual(toolApprovalNames(tools, ["tool-11", "tool-11"]), ["tool-1", "tool-11"]);
    assert.deepEqual(toolApprovalNames(tools, ["tool-11"], "replace"), ["tool-11"]);
    assert.throws(() => toolApprovalNames(tools, ["missing-tool"]), /重新发现/);
});
