/** 验证内网告警接入的代表性输入。 */
import assert from "node:assert/strict";
import test from "node:test";
import { run } from "./plugin.mjs";

test("内网告警接入", () => {
    assert.deepEqual(run("callback", { text: " CPU 偏高 \n\n 观察中 " }), {
        message: "内网告警\nCPU 偏高\n观察中",
    });
});
