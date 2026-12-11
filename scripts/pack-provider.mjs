/** 从独立供应商目录签发平台可验证的声明式制品。 */
import { createPrivateKey, sign } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const [id, keyId, directory = "dist"] = process.argv.slice(2);
const keyFile = process.env.MODEL_PROVIDER_SIGNING_KEY_FILE;
const slug = /^[a-z0-9][a-z0-9._-]{0,63}$/;
if (!slug.test(id ?? "") || !slug.test(keyId ?? "") || !keyFile) {
    throw new Error(
        "用法：设置 MODEL_PROVIDER_SIGNING_KEY_FILE 后运行 npm run pack:provider -- <id> <keyId> [目录]",
    );
}
const providerDirectory = new URL(`../providers/${id}/`, import.meta.url);
const source = await readFile(new URL("manifest.json", providerDirectory));
const manifest = JSON.parse(source);
if (
    manifest.id !== id ||
    manifest.protocolVersion !== 1 ||
    !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(manifest.version)
) {
    throw new Error("供应商清单的 ID、协议或版本无效。");
}
// 图标缺省的供应商仍可独立发布，存在的图标随清单一起签名。
const icon = await readFile(new URL("assets/icon.png", providerDirectory)).catch((error) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
});
if (icon) {
    const signature = Buffer.from("89504e470d0a1a0a", "hex");
    if (
        icon.length > 16 * 1024 ||
        icon.length < 33 ||
        !icon.subarray(0, 8).equals(signature) ||
        icon.readUInt32BE(8) !== 13 ||
        icon.toString("ascii", 12, 16) !== "IHDR" ||
        ![icon.readUInt32BE(16), icon.readUInt32BE(20)].every((size) => size > 0 && size <= 256)
    ) {
        throw new Error("供应商图标须为不超过 16 KiB、边长不超过 256 像素的 PNG。");
    }
}
const bytes = icon
    ? Buffer.from(JSON.stringify({ ...manifest, iconPng: icon.toString("base64") }))
    : source;
const key = createPrivateKey(await readFile(keyFile));
if (key.asymmetricKeyType !== "ed25519") throw new Error("需要 Ed25519 签名密钥。");
const output = join(directory, `${id}-${manifest.version}.modelpkg.json`);
await mkdir(directory, { recursive: true });
await writeFile(
    output,
    JSON.stringify(
        {
            keyId,
            manifest: bytes.toString("base64"),
            signature: sign(null, bytes, key).toString("base64"),
        },
        null,
        4,
    ) + "\n",
    { flag: "wx" },
);
console.log(output);
