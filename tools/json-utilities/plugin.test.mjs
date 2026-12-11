/** 验证JSON 工具的代表性输入。 */
import assert from "node:assert/strict";
import test from "node:test";
import { run } from "./plugin.mjs";

test("JSON 工具", () => {
    assert.deepEqual(run("format", { text: '{"a":1}' }), { text: '{\n  "a": 1\n}' });
});
