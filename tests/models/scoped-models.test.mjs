/** 验证 scoped-models 的行为与边界。 */

import { testProviders } from "../helpers/model-provider-packages.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ModelService } from "../../apps/agent-server/dist/modules/model/model-service.js";
import { ScopedModelService } from "../../apps/agent-server/dist/modules/model/scoped-model-service.js";
import { MemoryModelRepository } from "../../apps/agent-server/dist/modules/model/model-repository.js";
import { createApiHandler } from "../../apps/agent-server/dist/http/api.js";

const alice = {
    id: "alice",
    tenantId: "tenant",
    displayName: "Alice",
    authorizationRef: "test",
    permissionScopes: [],
    authorizedObjectIds: [],
};
const bob = { ...alice, id: "bob" };
const admin = { ...alice, id: "admin", permissionScopes: ["platform:admin"] };

/** 提供输入。 */
const input = (revision = 0, id = "main") => ({
    revision,
    id,
    name: "Test model",
    provider: "deepseek",
    region: "cn",
    model: "test-model",
    apiKey: "fake-test-key",
    enabled: true,
    isDefault: true,
    maxTokens: 1024,
    temperature: 0,
});

/** 提供fixture。 */
async function fixture() {
    const environment = { MODEL_ENCRYPTION_KEY: randomBytes(32).toString("hex") };
    const shared = new ModelService(
        new MemoryModelRepository(),
        environment,
        async () => {},
        undefined,
        await testProviders(),
    );
    const service = new ScopedModelService(shared, environment, undefined, async () => {});
    await service.initialize();
    return { service, shared, environment };
}

test("Mock: ordinary users manage only their own models; platform registry remains administrator-only", async () => {
    const { service } = await fixture();
    const personal = await service.personalFor(alice);
    await personal.save(input(), alice);
    await assert.rejects(personal.save(input(1), bob, "main"), { code: "FORBIDDEN" });
    await assert.rejects(personal.test("main", { revision: 1 }, bob), { code: "FORBIDDEN" });
    await assert.rejects(service.save(input(), alice), { code: "FORBIDDEN" });
    assert.throws(() => service.list(alice, true), { code: "FORBIDDEN" });
    await service.prepare(bob);
    await service.prepare(admin);
    assert.equal(service.list(bob).items.length, 0);
    assert.equal(service.list(admin).items.length, 0);
    const dto = personal.list(alice, true);
    assert.equal(JSON.stringify(dto).includes("fake-test-key"), false);
    assert.equal(dto.items[0].keyConfigured, true);
});

test("Mock: shared and private models coexist; personal defaults and pinned versions are owner-bound", async () => {
    const { service } = await fixture();
    await service.save(input(0, "shared"), admin);
    const personal = await service.personalFor(alice);
    await personal.save(input(), alice);
    await service.prepare(bob);
    const own = service.list(alice).items;
    assert.equal(own.length, 2);
    const model = own.find((item) => item.scope === "personal");
    assert.ok(model.id.length <= 64);
    assert.equal(service.select(undefined, alice).id, model.id);
    assert.equal(service.select(undefined, bob).id, "shared");
    const version = service.version(model.id, alice);
    assert.equal(service.modelForVersion(version, alice).model, "test-model");
    assert.throws(() => service.select(model.id, bob), { code: "MODEL_UNAVAILABLE" });
    assert.throws(() => service.modelForVersion(version, admin), { code: "MODEL_UNAVAILABLE" });
    await personal.save({ ...input(1), enabled: false, isDefault: false }, alice, "main");
    assert.throws(() => service.modelForVersion(version, alice), {
        code: "MODEL_CONFIGURATION_CHANGED",
    });
    assert.equal(service.select(undefined, alice).id, "shared");
});

test("Mock: ciphertext cannot be moved to another user or tenant; personal registries never seed platform credentials", async () => {
    const repository = new MemoryModelRepository();
    const environment = {
        MODEL_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
        DEEPSEEK_API_KEY: "platform-seed-must-not-copy",
    };
    const owner = { tenantId: alice.tenantId, userId: alice.id };
    const first = new ModelService(
        repository,
        environment,
        async () => {},
        owner,
        await testProviders(),
    );
    await first.initialize();
    assert.equal(first.list(alice).items.length, 0);
    await first.save(input(), alice);
    const stored = await repository.initialize(() => {
        throw Error("already initialized");
    });
    assert.ok(!JSON.stringify(stored).includes("fake-test-key"));
    await assert.rejects(
        new ModelService(repository, environment, async () => {}, {
            ...owner,
            userId: bob.id,
        }).initialize(),
        { code: "MODEL_CREDENTIAL_UNAVAILABLE" },
    );
    await assert.rejects(
        new ModelService(repository, environment, async () => {}, {
            ...owner,
            tenantId: "other",
        }).initialize(),
        { code: "MODEL_CREDENTIAL_UNAVAILABLE" },
    );
});

test("Mock: personal test bypasses platform admission and output caps but records usage; in-use edits use the owner-qualified model ID", async () => {
    const { service, shared } = await fixture();
    let acquired = 0,
        released = 0,
        settled = 0;
    shared.acquireTest = async () => {
        acquired++;
        return () => {
            released++;
        };
    };
    shared.usageForTest = () => ({
        finalize: async () => {
            settled++;
        },
    });
    shared.outputTokenLimit = () => 1;
    const personal = await service.personalFor(alice);
    await personal.save(input(), alice);
    assert.equal(personal.modelForVersion(personal.version("main", alice), alice).maxTokens, 1024);
    assert.equal((await personal.test("main", { revision: 1 }, alice)).ok, true);
    assert.equal(acquired, 0);
    assert.equal(released, 0);
    assert.equal(settled, 1);
    assert.equal((await personal.test("main", { revision: 1 }, alice)).ok, true);
    assert.equal(settled, 2);
    const id = service.list(alice).items[0].id;
    shared.isInUse = (current) => current === id;
    await assert.rejects(personal.save(input(1), alice, "main"), { code: "MODEL_IN_USE" });
    const other = await service.personalFor(bob);
    await other.save(input(), bob);
    await other.save(input(1), bob, "main");
});

test("HTTP Mock: personal configuration is available without admin while platform configuration remains forbidden", async () => {
    const { service } = await fixture();
    const handler = createApiHandler({
        identity: { authenticate: async () => alice },
        service: { models: service },
    });

    /** 请求当前状态。 */
    const request = (path, method = "GET", body) =>
        handler(
            new Request(`http://localhost/api/v1${path}`, {
                method,
                headers: { "content-type": "application/json" },
                ...(body ? { body: JSON.stringify(body) } : {}),
            }),
        );
    const credential = {
        revision: 0,
        provider: "deepseek",
        region: "cn",
        name: "Alice credential",
        apiKey: "fake-provider-test-key",
    };
    assert.equal((await request("/models/provider-credentials", "POST", credential)).status, 403);
    const saved = await request("/models/personal/provider-credentials", "POST", credential);
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).credentials[0].name, credential.name);
    assert.equal((await service.personalFor(bob)).list(bob, true).credentials, undefined);
    assert.equal((await request("/models/configuration")).status, 403);
    assert.equal((await request("/models/personal/configuration")).status, 200);
    const model = input(1);
    delete model.apiKey;
    assert.equal((await request("/models/personal/configuration", "POST", model)).status, 201);
    const list = await (await request("/models")).json();
    assert.equal(list.items[0].scope, "personal");
    assert.ok(!JSON.stringify(list).includes(credential.apiKey));
    assert.equal(
        (
            await request("/models/personal/configuration", "POST", {
                ...input(2, "other"),
                userId: bob.id,
            })
        ).status,
        400,
    );
});
