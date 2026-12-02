/** 验证新供应商的签名制品、官方端点和首期模型目录。 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const providers = [
    {
        id: "openai",
        baseURL: "https://api.openai.com/v1",
        modelIds: ["gpt-5.4", "gpt-5.4-mini", "gpt-5.4-nano"],
    },
    {
        id: "anthropic",
        baseURL: "https://api.anthropic.com/v1",
        modelIds: ["claude-sonnet-4-6", "claude-haiku-4-5-20251001", "claude-opus-4-6"],
    },
];

for (const { id, baseURL, modelIds } of providers) {
    test(`${id} 独立签名打包`, async (t) => {
        const directory = await mkdtemp(join(tmpdir(), "model-provider-"));
        t.after(() => rm(directory, { recursive: true, force: true }));
        const { privateKey, publicKey } = generateKeyPairSync("ed25519");
        const keyPath = join(directory, "private.pem");
        await writeFile(keyPath, privateKey.export({ format: "pem", type: "pkcs8" }));
        const output = execFileSync(
            process.execPath,
            [fileURLToPath(new URL("./pack-provider.mjs", import.meta.url)), id, "test", directory],
            { encoding: "utf8", env: { ...process.env, MODEL_PROVIDER_SIGNING_KEY_FILE: keyPath } },
        ).trim();
        const { keyId, manifest, signature } = JSON.parse(await readFile(output, "utf8"));
        const payload = Buffer.from(manifest, "base64");
        assert.equal(keyId, "test");
        assert.equal(verify(null, payload, publicKey, Buffer.from(signature, "base64")), true);

        const decoded = JSON.parse(payload);
        assert.equal(decoded.id, id);
        assert.equal(decoded.protocolVersion, 1);
        assert.equal(decoded.version, "1.1.0");
        assert.ok(decoded.description.length > 30 && decoded.description.length <= 240);
        assert.deepEqual(
            Buffer.from(decoded.iconPng, "base64"),
            await readFile(new URL(`../providers/${id}/assets/icon.png`, import.meta.url)),
        );
        assert.equal(basename(output), `${id}-${decoded.version}.modelpkg.json`);
        assert.deepEqual(decoded.regions, [{ id: "official", label: "官方服务", baseURL }]);
        assert.deepEqual(decoded.parameters, {});
        assert.deepEqual(
            decoded.models.map((model) => model.id),
            modelIds,
        );
        for (const model of decoded.models) {
            assert.deepEqual(model.regionIds, ["official"]);
            assert.deepEqual(model.capabilities, ["chat", "tool-calling"]);
        }
    });
}
