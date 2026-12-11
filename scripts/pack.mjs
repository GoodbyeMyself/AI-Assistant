/** 将独立集成构建产物签发为平台可校验的制品。 */
import { createPrivateKey, sign } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";

const [keyId, output = "dist", selected] = process.argv.slice(2);
const keyFile = process.env.INTEGRATION_SIGNING_KEY_FILE;
if (!/^[a-z0-9-]{1,60}$/.test(keyId ?? "") || !keyFile)
    throw new Error("Specify a release key ID and INTEGRATION_SIGNING_KEY_FILE.");
if (selected && !/^[a-z][a-z0-9-]{0,39}$/.test(selected)) throw new Error("Invalid package ID.");
const root = new URL("../extensions/", import.meta.url);
const packages = selected
    ? [selected]
    : (await readdir(root, { withFileTypes: true }))
          .filter((item) => item.isDirectory())
          .map(({ name }) => name)
          .sort();

for (const id of packages) {
    await pack(id);
}

/** 签发指定目录的清单和实现。 */
async function pack(id) {
    const source = new URL(id + "/", root);
    const manifest = JSON.parse(await readFile(new URL("manifest.json", source), "utf8"));
    const code = await readFile(new URL("plugin.mjs", source), "utf8");
    const key = createPrivateKey(await readFile(keyFile));
    if (key.asymmetricKeyType !== "ed25519") throw new Error("Ed25519 signing key required.");
    if (manifest.id !== id || manifest.kind !== "extension")
        throw new Error("Package directory and manifest do not match.");
    const icon = await readFile(new URL("icon.png", source));
    const header = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
    if (icon.length < 33 || icon.length > 32768 || !icon.subarray(0, header.length).equals(header))
        throw new Error("Use a PNG icon up to 32 KiB.");
    const width = icon.readUInt32BE(16);
    const height = icon.readUInt32BE(20);
    if (width < 1 || height < 1 || width > 256 || height > 256)
        throw new Error("Icon dimensions must be between 1 and 256 pixels.");
    const bytes = Buffer.from(
        JSON.stringify({ ...manifest, code, iconPng: icon.toString("base64") }),
    );
    const directory = resolve(output);
    await mkdir(directory, { recursive: true });
    const file = join(
        directory,
        manifest.id + "-" + manifest.version + "." + manifest.kind + "pkg.json",
    );
    await writeFile(
        file,
        JSON.stringify({
            keyId,
            manifest: bytes.toString("base64"),
            signature: sign(null, bytes, key).toString("base64"),
        }) + "\n",
        { flag: "wx" },
    );
    console.log(file);
}
