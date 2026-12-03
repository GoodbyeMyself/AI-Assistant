/** 验证内网表单接入的代表性输入。 */
import assert from "node:assert/strict";
import test from "node:test";
import { run } from "./plugin.mjs";

test("内网表单接入", () => {
    assert.deepEqual(run("callback", { text: '{"title":"测试","fields":{"状态":"待处理"}}' }), {
        message: '测试\n状态："待处理"',
    });
});
