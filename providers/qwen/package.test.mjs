/** 用临时签名密钥验证 qwen 独立打包与供应商兼容参数。 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

test("qwen 独立打包", async () => {
    const directory = await mkdtemp(join(tmpdir(), "model-provider-"));
    try {
        const { privateKey, publicKey } = generateKeyPairSync("ed25519");
        const keyPath = join(directory, "private.pem");
        await writeFile(keyPath, privateKey.export({ format: "pem", type: "pkcs8" }));
        const output = execFileSync(
            process.execPath,
            [
                fileURLToPath(new URL("../../scripts/pack-provider.mjs", import.meta.url)),
                "qwen",
                "test",
                directory,
            ],
            { encoding: "utf8", env: { ...process.env, MODEL_PROVIDER_SIGNING_KEY_FILE: keyPath } },
        );
        const pkg = JSON.parse(await readFile(output.trim(), "utf8"));
        const payload = Buffer.from(pkg.manifest, "base64");
        assert.equal(verify(null, payload, publicKey, Buffer.from(pkg.signature, "base64")), true);
        const manifest = JSON.parse(payload);
        assert.deepEqual(
            Buffer.from(manifest.iconPng, "base64"),
            await readFile(new URL("./assets/icon.png", import.meta.url)),
        );
        assert.deepEqual(
            manifest.models.map(({ id }) => id),
            ["qwen3.8-flash", "qwen3.8-max", "qwen3.7-plus", "qwen3.5-plus"],
        );
        assert.ok(
            manifest.models.every(
                ({ regionIds, capabilities }) =>
                    regionIds.every((region) => manifest.regions.some(({ id }) => id === region)) &&
                    capabilities.includes("tool-calling"),
            ),
        );
        assert.equal(manifest.id, "qwen");
        assert.deepEqual(
            manifest.regions.map(({ id }) => id),
            ["cn", "intl", "us"],
        );
        assert.deepEqual(manifest.parameters, { enable_thinking: false });
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
