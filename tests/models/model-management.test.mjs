/** 验证 model-management 的行为与边界。 */

import {
    createProviderFixture,
    installTestProviders,
    testProviders,
} from "../helpers/model-provider-packages.mjs";
import { MockIdentityProvider } from "../helpers/mock-identity.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { ModelService } from "../../apps/agent-server/dist/modules/model/model-service.js";
import { MemoryModelRepository } from "../../apps/agent-server/dist/modules/model/model-repository.js";
import { createAgentApplication } from "../../apps/agent-server/dist/composition/create-application.js";
import { AIMessage } from "@langchain/core/messages";
import { BudgetedFakeStreamingChatModel as FakeStreamingChatModel } from "../helpers/budgeted-model.mjs";
import { randomBytes } from "node:crypto";

const admin = {
    id: "admin",
    tenantId: "test",
    displayName: "Admin",
    authorizationRef: "test",
    permissionScopes: ["platform:admin"],
    authorizedObjectIds: [],
};
const user = { ...admin, id: "user", permissionScopes: [] };

/** 提供environment。 */
const environment = () => ({ MODEL_ENCRYPTION_KEY: randomBytes(32).toString("hex") });

/** 提供输入。 */
const input = (revision = 0, id = "deepseek-main") => ({
    revision,
    id,
    name: "业务模型",
    provider: "deepseek",
    region: "cn",
    model: "test-model",
    apiKey: "test-only-api-key",
    enabled: true,
    isDefault: true,
    maxTokens: 2048,
    temperature: 0,
});

/** 提供fixture。 */
async function fixture(probe = async () => {}) {
    const repository = new MemoryModelRepository(),
        env = environment(),
        service = new ModelService(repository, env, probe, undefined, await testProviders());
    await service.initialize();
    return { service, repository, env };
}

test("keys are authenticated encrypted, never returned; restart ignores old environment seed", async () => {
    const { service, repository, env } = await fixture();
    const saved = await service.save(input(), admin);
    assert.equal(saved.items[0].keyConfigured, true);
    assert.equal(JSON.stringify(saved).includes("test-only-api-key"), false);
    const stored = await repository.initialize(() => {
        throw Error("must not reseed");
    });
    assert.equal(JSON.stringify(stored).includes("test-only-api-key"), false);
    const restarted = new ModelService(
        repository,
        { ...env, DEEPSEEK_API_KEY: "must-not-import" },
        undefined,
        undefined,
        service.providers,
    );
    await restarted.initialize();
    assert.equal(restarted.version(), "deepseek-main@1~1");
    await assert.rejects(new ModelService(repository, environment()).initialize(), {
        code: "MODEL_CREDENTIAL_UNAVAILABLE",
    });
});

test("regional credentials can be saved without models and only update their dependent versions", async () => {
    const { service, repository, env } = await fixture();
    const credential = {
        revision: 0,
        provider: "deepseek",
        region: "cn",
        name: "主凭据",
        apiKey: "test-only-provider-key",
    };
    await assert.rejects(service.saveProviderCredential(credential, user), { code: "FORBIDDEN" });
    const storedCredential = await service.saveProviderCredential(credential, admin);
    assert.deepEqual(storedCredential.items, []);
    assert.deepEqual(storedCredential.credentials, [
        { provider: "deepseek", region: "cn", name: "主凭据" },
    ]);
    assert.equal(JSON.stringify(storedCredential).includes(credential.apiKey), false);
    const model = input(1, "shared-model");
    delete model.apiKey;
    await assert.rejects(service.save({ ...model, provider: "qwen" }, admin), {
        code: "MODEL_CONFIGURATION_INVALID",
    });

    await service.save(model, admin);
    const legacy = { ...input(2, "legacy-model"), isDefault: false };
    const configured = await service.save(legacy, admin);
    assert.equal(configured.items.find(({ id }) => id === model.id).keySource, "provider");
    assert.equal(configured.items.find(({ id }) => id === legacy.id).keySource, "model");
    const previousVersion = service.version();

    service.isInUse = (id) => id === model.id;
    const updated = { ...credential, revision: 3, apiKey: "test-only-replacement-key" };
    await assert.rejects(service.saveProviderCredential(updated, admin), { code: "MODEL_IN_USE" });
    assert.equal(service.version(), previousVersion);
    service.isInUse = () => false;
    const rotated = await service.saveProviderCredential(updated, admin);
    assert.equal(rotated.items.find(({ id }) => id === legacy.id).version, 1);
    assert.throws(() => service.modelForVersion(previousVersion), {
        code: "MODEL_CONFIGURATION_CHANGED",
    });
    assert.equal(service.modelForVersion(service.version()).model, model.model);
    assert.equal(JSON.stringify(await repository.initialize()).includes(updated.apiKey), false);

    const restarted = new ModelService(repository, env, undefined, undefined, service.providers);
    await restarted.initialize();
    assert.equal(restarted.version(), service.version());
    assert.equal(restarted.modelForVersion(restarted.version()).model, model.model);
});

test("only admins manage and test; input cannot supply arbitrary network targets", async () => {
    const { service } = await fixture();
    assert.throws(() => service.list(user, true), { code: "FORBIDDEN" });
    await assert.rejects(service.save(input(), user), { code: "FORBIDDEN" });
    await assert.rejects(service.test("deepseek-main", { revision: 0 }, user), {
        code: "FORBIDDEN",
    });
    await assert.rejects(service.save({ ...input(), baseURL: "http://127.0.0.1" }, admin), {
        code: "MODEL_CONFIGURATION_INVALID",
    });
    await assert.rejects(service.save({ ...input(), apiKey: "bad\nheader" }, admin), {
        code: "MODEL_CONFIGURATION_INVALID",
    });
});

test("model selection, defaults, immutable run versions and disabled models fail closed", async () => {
    const { service } = await fixture();
    assert.throws(() => service.select(), { code: "MODEL_UNAVAILABLE" });
    await service.save(input(), admin);
    const client = service.modelForVersion(service.version());
    await service.save({ ...input(1, "qwen-main"), provider: "qwen", model: "qwen-plus" }, admin);
    assert.equal(service.select().provider, "qwen");
    assert.equal(service.list(user).items.filter((m) => m.isDefault).length, 1);
    assert.equal(client.model, "test-model");
    await service.save({ ...input(2), enabled: false, isDefault: false }, admin, "deepseek-main");
    assert.throws(() => service.modelForVersion("deepseek-main@1~1"), {
        code: "MODEL_CONFIGURATION_CHANGED",
    });
    assert.equal(service.list(user).items.length, 1);
    await assert.rejects(service.save(input(1, "stale"), admin), {
        code: "MODEL_CONFIGURATION_CONFLICT",
    });
});

test("key preservation and provider changes require a new credential", async () => {
    const { service } = await fixture();
    await service.save(input(), admin);
    const value = input(1);
    delete value.apiKey;
    await service.save({ ...value, name: "新名称" }, admin, "deepseek-main");
    assert.equal(service.version(), "deepseek-main@2~1");
    await assert.rejects(
        service.save({ ...value, revision: 2, provider: "qwen" }, admin, "deepseek-main"),
        { code: "MODEL_CONFIGURATION_INVALID" },
    );
    await assert.rejects(service.save({ ...input(2), enabled: false }, admin, "deepseek-main"), {
        code: "MODEL_CONFIGURATION_INVALID",
    });
});

test("probe executes no business tools and hides upstream credentials/errors", async () => {
    let calls = 0;
    const { service } = await fixture(async () => {
        calls++;
        throw Error("Authorization: test-only-api-key");
    });
    await service.save({ ...input(), enabled: false, isDefault: false }, admin);
    const result = await service.test("deepseek-main", { revision: 1 }, admin);
    assert.equal(calls, 1);
    assert.equal(result.ok, false);
    assert.equal(JSON.stringify(result).includes("test-only-api-key"), false);
    await assert.rejects(service.test("deepseek-main", { revision: 1 }, admin), {
        code: "RATE_LIMITED",
    });
});

test("empty registry platform starts; authenticated model management routes are guarded", async () => {
    const app = await createAgentApplication({
        identity: new MockIdentityProvider(),
        managedModels: { environment: environment() },
    });
    try {
        const get = await app.handler(
            new Request("http://local/api/v1/models", {
                headers: { authorization: "Bearer mock-token-user-a" },
            }),
        );
        assert.equal(get.status, 200);
        assert.deepEqual((await get.json()).items, []);
        const denied = await app.handler(
            new Request("http://local/api/v1/models/configuration", {
                headers: { authorization: "Bearer mock-token-user-a" },
            }),
        );
        assert.equal(denied.status, 403);
        const session = await app.service.createSession({ mode: "standalone" }, user);
        await assert.rejects(
            app.service.createRun(
                session.id,
                {
                    message: "hello",
                    contextSnapshotId: crypto.randomUUID(),
                    clientRequestId: "one",
                },
                user,
            ),
            { code: "MODEL_UNAVAILABLE" },
        );
    } finally {
        await app.dispose();
    }
});

/** 应用测试沿生产入口安装签名包，测试结束自动清理目录。 */
async function applicationWithProviders(identity) {
    const signed = await createProviderFixture();
    try {
        const app = await createAgentApplication({
            identity,
            managedModels: {
                environment: { ...environment(), ...signed.environment },
            },
        });
        await installTestProviders(app.models.providers, admin);
        return app;
    } finally {
        await signed.close();
    }
}

test("session switch persists and active runs cannot change model; run records retain exact version", async () => {
    const app = await applicationWithProviders(new MockIdentityProvider());
    try {
        await app.models.save(input(), admin);
        await app.models.save(
            { ...input(1, "qwen-main"), provider: "qwen", model: "qwen-plus", isDefault: false },
            admin,
        );
        const session = await app.service.createSession({ mode: "standalone" }, user);
        assert.equal(session.modelId, "deepseek-main");
        await app.service.patchSession(session.id, { modelId: "qwen-main" }, user);
        await assert.rejects(
            Promise.resolve().then(() =>
                app.service.patchSession(
                    session.id,
                    { modelId: "deepseek-main" },
                    { ...user, id: "another" },
                ),
            ),
            { code: "NOT_FOUND" },
        );
        const snapshotId = crypto.randomUUID();
        app.store.saveSnapshot({
            id: snapshotId,
            version: "1",
            ownerId: user.id,
            tenantId: user.tenantId,
            capturedAt: new Date().toISOString(),
            context: {},
        });
        app.runner.start = () => {}; // Store-level concurrency test; no simulated model answer.
        const run = await app.service.createRun(
            session.id,
            { message: "hello", contextSnapshotId: snapshotId, clientRequestId: "one" },
            user,
        );
        assert.equal(run.modelConfigVersion, "qwen-main@1~2");
        const registry = app.models.providers;
        const { provider } = registry.resolve("qwen", "cn");
        const uninstall = () =>
            registry.change(
                {
                    action: "uninstall",
                    id: "qwen",
                    revision: 2,
                    digest: provider.digest,
                },
                admin,
                (id) => app.models.providerInUse(id),
            );
        await assert.rejects(uninstall(), { code: "MODEL_PROVIDER_IN_USE" });
        await assert.rejects(
            Promise.resolve().then(() =>
                app.service.patchSession(session.id, { modelId: "deepseek-main" }, user),
            ),
            { code: "RUN_CONFLICT" },
        );
        await assert.rejects(
            app.models.save(
                { ...input(2, "qwen-main"), provider: "qwen", isDefault: false },
                admin,
                "qwen-main",
            ),
            { code: "MODEL_IN_USE" },
        );
        app.store.registerInterrupts(run.id, [
            { id: "pending", reason: "approval", message: "confirm" },
        ]);
        app.store.setRunStatus(run.id, "interrupted");
        await assert.rejects(uninstall(), { code: "MODEL_PROVIDER_IN_USE" });
        await assert.rejects(
            Promise.resolve().then(() =>
                app.service.patchSession(session.id, { modelId: "deepseek-main" }, user),
            ),
            { code: "RUN_CONFLICT" },
        );
        const resumed = app.store.createResumeRun({
            principal: user,
            interruptedRunId: run.id,
            response: { interruptId: "pending", status: "cancelled", clientRequestId: "cancel" },
        });
        app.store.setRunStatus(resumed.run.id, "cancelled");
        app.store.setRunStatus(run.id, "completed");
        await app.service.patchSession(session.id, { modelId: "deepseek-main" }, user);
        await uninstall();
        assert.equal(app.store.requireRun(run.id, user).modelConfigVersion, "qwen-main@1~2");
    } finally {
        await app.dispose();
    }
});

test("official Deep Agents uses the selected model per run and keeps the same conversation thread (Mock providers)", async () => {
    const app = await applicationWithProviders(new MockIdentityProvider());
    try {
        await app.models.save(input(), admin);
        await app.models.save(
            { ...input(1, "qwen-main"), provider: "qwen", model: "qwen-plus", isDefault: false },
            admin,
        );
        const selected = [];
        const original = app.models.modelForVersion.bind(app.models);
        app.models.modelForVersion = (version) => {
            original(version);
            selected.push(version);
            return new FakeStreamingChatModel({
                responses: [new AIMessage("模拟模型回答 " + version)],
            });
        };
        const session = await app.service.createSession({ mode: "standalone" }, user);
        const snapshotId = crypto.randomUUID();
        app.store.saveSnapshot({
            id: snapshotId,
            version: 1,
            ownerId: user.id,
            tenantId: user.tenantId,
            mode: "standalone",
            capturedAt: new Date().toISOString(),
            context: {
                user: { id: user.id, displayName: user.displayName },
                permissions: { scopes: [] },
            },
        });
        const first = await app.service.createRun(
            session.id,
            { message: "第一轮", contextSnapshotId: snapshotId, clientRequestId: "first" },
            user,
        );
        await app.runner.wait(first.id);
        assert.equal(app.store.requireRun(first.id, user).status, "completed");
        await app.service.patchSession(session.id, { modelId: "qwen-main" }, user);
        const second = await app.service.createRun(
            session.id,
            { message: "第二轮", contextSnapshotId: snapshotId, clientRequestId: "second" },
            user,
        );
        await app.runner.wait(second.id);
        assert.equal(app.store.requireRun(second.id, user).status, "completed");
        assert.deepEqual(selected, ["deepseek-main@1~1", "qwen-main@1~2"]);
        assert.equal(app.store.requireSession(session.id, user).threadId, session.threadId);
        assert.equal(app.store.listMessages(session.id, user).length, 4);
    } finally {
        await app.dispose();
    }
});

test("session context usage counts checkpoint messages against the selected model limit", async () => {
    const identity = new MockIdentityProvider();
    const app = await applicationWithProviders(identity);
    try {
        await app.models.save({ ...input(), autoCompactTokenLimit: 2048 }, admin);
        const owner = await identity.authenticate("Bearer mock-token-user-a");
        const session = await app.service.createSession({ mode: "standalone" }, owner);
        const config = { configurable: { thread_id: session.threadId } };
        await app.agent.updateState(
            config,
            { messages: [new AIMessage("x".repeat(1200))] },
            "__start__",
        );
        const url = `http://local/api/v1/sessions/${session.id}/context-usage`;
        const request = (token) =>
            app.handler(
                new Request(url, {
                    headers: { authorization: `Bearer ${token}` },
                }),
            );
        const response = await request("mock-token-user-a");
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), {
            estimatedTokens: 300,
            autoCompactTokenLimit: 2048,
        });
        assert.equal((await request("mock-token-user-b")).status, 404);
    } finally {
        await app.dispose();
    }
});
