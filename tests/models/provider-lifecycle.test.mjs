/** 验证声明式制品、管理授权、模型接续和供应商持久化。 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { unlink } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import { createProviderFixture } from "../helpers/model-provider-packages.mjs";
import { ModelProviderRegistry } from "../../apps/agent-server/dist/modules/model/provider-registry.js";
import { ModelService } from "../../apps/agent-server/dist/modules/model/model-service.js";
import { PostgresModelRepository } from "../../apps/agent-server/dist/modules/model/model-repository.js";
import { createAgentApplication } from "../../apps/agent-server/dist/composition/create-application.js";

const admin = {
    id: "provider-admin",
    tenantId: "provider-test",
    displayName: "Provider admin",
    permissionScopes: ["platform:admin"],
    authorizedObjectIds: [],
    authorizationRef: "test",
};
const user = { ...admin, id: "provider-user", permissionScopes: [] };
const key = { MODEL_ENCRYPTION_KEY: randomBytes(32).toString("hex") };

/** 执行已读取版本的生命周期操作。 */
const change = (registry, provider, action, revision, inUse = async () => false) =>
    registry.change({ id: provider.id, action, revision, digest: provider.digest }, admin, inUse);

test("HTTP: 只展示信任制品，按摘要安装升级，卸载保留已保存的平台与个人配置", async (t) => {
    const fixture = await createProviderFixture();
    t.after(fixture.close);
    const iconPng =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2RkAAAAASUVORK5CYII=";
    const recommended = [
        {
            id: "known-model",
            label: "Named model",
            regionIds: ["cn"],
            capabilities: ["chat", "tool-calling"],
        },
    ];
    const description = "供应商官方 API，支持对话与工具调用。";
    await fixture.publish("deepseek", "1.0.0", { description, iconPng, models: recommended });
    await fixture.publish("deepseek", "7.0.0", { description: "字".repeat(241) });
    await fixture.publish("deepseek", "5.0.0", {
        models: [{ ...recommended[0], regionIds: ["us"] }],
    });
    await fixture.publish("deepseek", "6.0.0", { models: [...recommended, ...recommended] });
    await fixture.publish("deepseek", "4.0.0", {
        iconPng: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>").toString("base64"),
    });
    await fixture.publish("deepseek", "3.0.0", {
        regions: [{ id: "cn", label: "未批准", baseURL: "https://example.com" }],
    });
    await fixture.publish("deepseek", "2.0.0", {}, true);
    const app = await createAgentApplication({
        identity: { authenticate: async (value) => (value === "Bearer admin" ? admin : user) },
        managedModels: { environment: { ...key, ...fixture.environment } },
    });
    t.after(() => app.dispose());

    /** 同时覆盖前端所用 HTTP 契约和真实生命周期。 */
    const request = (principal = admin, value) =>
        app.handler(
            new Request("http://local/api/v1/models/providers", {
                method: value ? "POST" : "GET",
                headers: {
                    authorization: principal === admin ? "Bearer admin" : "Bearer user",
                    "content-type": "application/json",
                },
                ...(value ? { body: JSON.stringify(value) } : {}),
            }),
        );
    const initial = await (await request()).json();
    assert.deepEqual(initial.available.map(({ id }) => id).sort(), ["deepseek", "qwen"]);
    assert.deepEqual((await (await request(user)).json()).available, []);
    const first = initial.available.find(({ id }) => id === "deepseek");
    assert.equal(first.description, description);
    assert.equal(first.iconPng, iconPng);
    assert.deepEqual(first.models, recommended);
    assert.equal(initial.available.find(({ id }) => id === "qwen").iconPng, undefined);
    assert.equal(initial.available.find(({ id }) => id === "qwen").description, undefined);
    assert.equal(initial.available.find(({ id }) => id === "qwen").models, undefined);
    const install = { action: "install", id: first.id, digest: first.digest, revision: 0 };
    assert.equal((await request(user, install)).status, 403);
    assert.equal((await request(admin, { ...install, digest: "f".repeat(64) })).status, 409);
    assert.equal((await request(admin, install)).status, 204);
    const visible = (await (await request(user)).json()).installed[0];
    assert.equal(visible.description, description);
    assert.equal(visible.iconPng, iconPng);
    assert.deepEqual(visible.models, recommended);
    assert.equal((await request(admin, install)).status, 409);

    const input = {
        id: "primary",
        name: "Model",
        isDefault: true,
        enabled: true,
        provider: "deepseek",
        model: "test-model",
        region: "cn",
        maxTokens: 1024,
        temperature: 0,
        revision: 0,
        apiKey: "model-fixture-key",
    };
    await app.models.save(input, admin);
    const personal = await app.models.personalFor(user);
    await personal.save(input, user);
    const version = app.models.version("primary", user);
    const previous = app.models.modelForVersion(version, user);
    assert.equal(previous.model, "test-model");
    assert.deepEqual(previous.modelKwargs.thinking, { type: "disabled" });

    const newFile = await fixture.publish("deepseek", "2.0.0");
    const next = (await (await request()).json()).available.find(({ id }) => id === "deepseek");
    const upgrade = { action: "upgrade", id: next.id, digest: next.digest, revision: 1 };
    const release = app.models.providers.acquire("deepseek");
    assert.equal((await request(admin, upgrade)).status, 409);
    release();
    app.models.isInUse = (id) => id.startsWith("u:");
    assert.equal((await request(admin, upgrade)).status, 409);
    app.models.isInUse = () => false;
    await fixture.publish("deepseek", "2.0.0", {}, true);
    assert.equal((await request(admin, upgrade)).status, 409);
    assert.equal(app.models.version("primary", user), version);
    await fixture.publish("deepseek", "2.0.0");
    assert.equal((await request(admin, upgrade)).status, 204);
    assert.throws(() => app.models.modelForVersion(version, user), {
        code: "MODEL_CONFIGURATION_CHANGED",
    });
    assert.deepEqual(
        app.models.list(admin, true).items.map(({ id, keyConfigured }) => ({ id, keyConfigured })),
        [{ id: "primary", keyConfigured: true }],
    );
    const afterUpgrade = app.models.version("primary", user);
    await unlink(newFile);
    assert.equal(app.models.version("primary", user), afterUpgrade);
    const uninstall = { action: "uninstall", id: next.id, digest: next.digest, revision: 2 };
    assert.equal((await request(admin, uninstall)).status, 204);
    assert.deepEqual(app.models.list(user).items, []);
    assert.equal(personal.list(user, true).items[0].providerAvailable, false);
    assert.equal(app.models.list(admin, true).items[0].keyConfigured, true);
    assert.equal((await request(admin, { ...install, revision: 3 })).status, 204);
    assert.notEqual(app.models.version("primary", user), version);
    assert.equal(personal.list(user, true).items[0].providerAvailable, true);
});

const db = process.env.MODEL_PROVIDERS_TEST_DATABASE_URL;
if (db && !decodeURIComponent(new URL(db).pathname).endsWith("_providers_test"))
    throw new Error("Use an empty dedicated *_providers_test database.");

test(
    "PostgreSQL: 已安装包独立于目录持久化，接续既有加密模型，保留事务审计",
    { skip: !db },
    async (t) => {
        const require = createRequire(
            new URL("../../apps/agent-server/package.json", import.meta.url),
        );
        const { Pool } = require("pg");
        const pool = new Pool({ connectionString: db });
        t.after(() => pool.end());
        const fixture = await createProviderFixture();
        t.after(fixture.close);
        await pool.query("CREATE SCHEMA assistant");
        await pool.query(
            "CREATE TABLE assistant.audit_events(id text PRIMARY KEY,owner_id text,tenant_id text,action text,resource_id text,outcome text)",
        );
        const registry = new ModelProviderRegistry(fixture.environment, pool);
        await registry.initialize();
        const { available } = await registry.list(admin);
        const qwen = available.find(({ id }) => id === "qwen");
        await change(registry, qwen, "install", 0);
        const repo = new PostgresModelRepository(pool);
        const model = new ModelService(repo, key, async () => {}, undefined, registry);
        await model.initialize();
        await model.save(
            {
                id: "saved",
                name: "Saved",
                isDefault: true,
                enabled: true,
                provider: "qwen",
                model: "test-model",
                region: "cn",
                maxTokens: 1024,
                temperature: 0,
                revision: 0,
                apiKey: "private-test-key",
            },
            admin,
        );
        const version = model.version("saved", user);
        await fixture.close();
        const restart = new ModelProviderRegistry(
            { ...fixture.environment, MODEL_PROVIDER_CATALOG_DIR: "" },
            pool,
        );
        await restart.initialize();
        const reopenedModel = new ModelService(repo, key, async () => {}, undefined, restart);
        await reopenedModel.initialize();
        assert.equal(reopenedModel.version("saved", user), version);
        assert.equal((await restart.list(admin)).installed[0].digest, qwen.digest);
        assert.equal((await reopenedModel.test("saved", { revision: 1 }, admin)).ok, true);
        await change(restart, qwen, "uninstall", 1);
        assert.deepEqual(
            (await pool.query("SELECT action FROM assistant.audit_events ORDER BY action")).rows,
            [
                { action: "model.configuration.updated" },
                { action: "model.provider.install" },
                { action: "model.provider.uninstall" },
            ],
        );
        assert.equal(reopenedModel.list(admin, true).items[0].keyConfigured, true);
        assert.deepEqual(reopenedModel.list(user).items, []);
    },
);
