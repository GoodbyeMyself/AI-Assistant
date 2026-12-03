/** 验证独立包的签名覆盖清单和实际模块。 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("signs the executable module and manifest", async (t) => {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const path = await mkdtemp(join(tmpdir(), "assistant-integration-"));
    t.after(() => rm(path, { recursive: true, force: true }));
    const key = join(path, "private.pem");
    await writeFile(key, privateKey.export({ type: "pkcs8", format: "pem" }));
    const filenames = execFileSync(process.execPath, ["scripts/pack.mjs", "test", path], {
        encoding: "utf8",
        env: { ...process.env, INTEGRATION_SIGNING_KEY_FILE: key },
    })
        .trim()
        .split(/\r?\n/);
    const ids = (await readdir("extensions")).sort();
    assert.equal(filenames.length, ids.length);

    for (const [index, filename] of filenames.entries()) {
        const source = new URL("../extensions/" + ids[index] + "/", import.meta.url);
        const envelope = JSON.parse(await readFile(filename, "utf8"));
        const data = Buffer.from(envelope.manifest, "base64");
        assert.ok(verify(null, data, publicKey, Buffer.from(envelope.signature, "base64")));
        const { code, iconPng, ...manifest } = JSON.parse(data);
        assert.deepEqual(
            manifest,
            JSON.parse(await readFile(new URL("manifest.json", source), "utf8")),
        );
        assert.deepEqual(
            Buffer.from(iconPng, "base64"),
            await readFile(new URL("icon.png", source)),
        );
        assert.equal(code, await readFile(new URL("plugin.mjs", source), "utf8"));
        assert.equal(typeof (await import(new URL("plugin.mjs", source))).run, "function");
    }
});
