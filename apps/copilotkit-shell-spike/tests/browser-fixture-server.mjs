/* global console, process */

/**
 * 浏览器验收用本地 agent-server Fixture。
 *
 * 监听 127.0.0.1:3000，配合 MockIdentityProvider 接受 Spike 页面中的 Mock Token，
 * 并返回固定中文 assistant 增量，便于人工验证 CopilotChat 事件流。
 */

import {
    AgentService,
    ContextService,
    createApiHandler,
    createNodeHttpServer,
    InMemoryAgentStore,
    MockContextAuthorizer,
    MockIdentityProvider,
} from "../../agent-server/dist/index.js";

const store = new InMemoryAgentStore("copilotkit-browser-fixture@1");

const runner = {
    /** 浏览器演示 Run：输出固定质量分文案，不调用真实模型。 */
    start(run) {
        store.setRunStatus(run.id, "running");
        store.appendEvent(run.id, "run.started", { modelConfigVersion: "browser-fixture@1" });
        store.appendEvent(run.id, "message.delta", {
            delta: "订单数据集质量趋势稳定，当前模拟质量分为 96%。",
        });
        store.appendEvent(run.id, "run.completed", { evidenceRefs: [] });
        store.setRunStatus(run.id, "completed");
    },

    /** Fixture 不覆盖 Stop/cancel 场景。 */
    cancel() {},
};

const service = new AgentService(store, new ContextService(new MockContextAuthorizer()), runner);

const handler = createApiHandler({
    identity: new MockIdentityProvider(),
    service,
});

const server = createNodeHttpServer(handler);

server.listen(3000, "127.0.0.1", () => {
    console.log("CopilotKit browser fixture listening on http://127.0.0.1:3000");
});

/** 收到终止信号时优雅关闭 HTTP 服务并退出进程。 */
function close() {
    server.close(() => process.exit(0));
}

process.once("SIGINT", close);
process.once("SIGTERM", close);
