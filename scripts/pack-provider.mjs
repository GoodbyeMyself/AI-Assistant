/** 从独立供应商目录签发平台可验证的声明式制品。 */
import { createPrivateKey, sign } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const [id, keyId, directory = "dist"] = process.argv.slice(2);
const keyFile = process.env.MODEL_PROVIDER_SIGNING_KEY_FILE;
const slug = /^[a-z0-9][a-z0-9._-]{0,63}$/;
if (!slug.test(id ?? "") || !slug.test(keyId ?? "") || !keyFile) {
    throw new Error("用法：设置 MODEL_PROVIDER_SIGNING_KEY_FILE 后运行 npm run pack:provider -- <id> <keyId> [目录]");
}
const bytes = await readFile(new URL(`../providers/${id}/manifest.json`, import.meta.url));
const manifest = JSON.parse(bytes);
if (manifest.id !== id || manifest.protocolVersion !== 1 ||
    !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(manifest.version)) {
    throw new Error("供应商清单的 ID、协议或版本无效。");
}
const key = createPrivateKey(await readFile(keyFile));
if (key.asymmetricKeyType !== "ed25519") throw new Error("需要 Ed25519 签名密钥。");
const output = join(directory, `${id}-${manifest.version}.modelpkg.json`);
await mkdir(directory, { recursive: true });
await writeFile(output, JSON.stringify({
    keyId,
    manifest: bytes.toString("base64"),
    signature: sign(null, bytes, key).toString("base64"),
}, null, 4) + "\n", { flag: "wx" });
console.log(output);
