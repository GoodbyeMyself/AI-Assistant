/** 验证 navigation 的行为与边界。 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import ts from "typescript";

test("Web navigation exposes personal models while hiding session management from ordinary users", async () => {
    const source = await readFile(
        new URL("../../apps/assistant-web/src/config/navigation.tsx", import.meta.url),
        "utf8",
    );
    const output = ts.transpileModule(source, {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            jsx: ts.JsxEmit.ReactJSX,
            target: ts.ScriptTarget.ES2023,
        },
    }).outputText;
    const exports = {};
    const load = createRequire(new URL("../../apps/assistant-web/package.json", import.meta.url));
    // 此处只验导航权限，渲染图标由 Web 构建验证。避免 Node 加载 UI 包的样式文件。
    const require = (id) =>
        id === "@assistant/assistant-ui" ? { IconFont: () => null } : load(id);
    runInNewContext(output, { exports, require, Set });
    const items = exports.visibleNavigation(false, true);
    const paths = Array.from(items, (item) => item.path);
    for (const path of ["/integrations", "/settings", "/my-connections", "/token-usage"])
        assert.ok(paths.includes(path));
    for (const path of [
        "/audit",
        "/models",
        "/platform-extensions",
        "/security",
        "/mcp",
        "/run-traces",
        "/run-feedback",
    ])
        assert.ok(!paths.includes(path));
    for (const path of ["/accounts", "/protection-audit", "/trace-operations", "/security/rules"])
        assert.ok(exports.ADMIN_PAGE_PATHS.has(path));
    assert.ok(!exports.ADMIN_PAGE_PATHS.has("/run-traces"));
    assert.ok(!exports.ADMIN_PAGE_PATHS.has("/models"));
    assert.ok(!exports.ADMIN_PAGE_PATHS.has("/integrations"));
    assert.ok(!exports.ADMIN_PAGE_PATHS.has("/settings"));
    assert.ok(exports.ADMIN_PAGE_PATHS.has("/platform-extensions"));
    const adminItems = exports.visibleNavigation(true, true);
    assert.equal(adminItems.find((item) => item.path === "/integrations")?.name, "集成");
    assert.equal(adminItems.find((item) => item.path === "/settings")?.name, "系统配置");
    assert.equal(adminItems[1]?.path, "/run-traces");
    assert.equal(adminItems.find((item) => item.path === "/run-feedback")?.name, "反馈与评测");
    assert.ok(exports.ADMIN_PAGE_PATHS.has("/run-feedback"));
    assert.ok(!adminItems.some((item) => item.path === "/token-usage"));
    assert.ok(adminItems.some((item) => item.path === "/security/overview" && !item.children));
    assert.ok(!paths.includes("/security/overview"));
    assert.ok(!paths.includes("/more"));
    const more = adminItems.find((item) => item.path === "/more");
    assert.equal(more?.name, "更多");
    const groupedPaths = ["/protection-audit", "/trace-operations", "/security/rules"];
    assert.deepEqual(
        Array.from(more.children, (child) => child.path),
        groupedPaths,
    );
    for (const path of groupedPaths) {
        assert.ok(!adminItems.some((item) => item.path === path));
        assert.ok(!paths.includes(path));
    }
});
