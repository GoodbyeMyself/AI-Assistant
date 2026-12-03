/** 验证行处理工具的代表性输入。 */
import assert from "node:assert/strict";
import test from "node:test";
import { run } from "./plugin.mjs";

test("行处理工具", () => {
    assert.deepEqual(run("unique", { text: "甲\n乙\n甲\n" }), { text: "甲\n乙" });
});
