/** 验证原有样例包的运行行为。 */
import assert from "node:assert/strict";
import test from "node:test";
import { run } from "./plugin.mjs";

test("internal-message", () => {
    assert.deepEqual(run("callback", { text: "甲乙" }), { message: "甲乙" });
});
