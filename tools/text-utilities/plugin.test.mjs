/** 验证原有样例包的运行行为。 */
import assert from "node:assert/strict";
import test from "node:test";
import { run } from "./plugin.mjs";

test("text-utilities", () => {
    assert.deepEqual(run("count", { text: "甲乙" }), { count: 2 });
});
