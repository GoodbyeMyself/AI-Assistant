/** 测试用本地制品和显式安装入口；只使用临时生成的签名密钥。 */
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelProviderRegistry } from "../../apps/agent-server/dist/modules/model/provider-registry.js";

const endpoints = {
    deepseek: ["https://api.deepseek.com"],
    qwen: ["https://dashscope.aliyuncs.com/compatible-mode/v1"],
};

const admin = { id: "model-provider-test", tenantId: "test", permissionScopes: ["platform:admin"] };

/** 生成可注册的签名目录，使用方负责清理目录。 */
export async function createProviderFixture() {
    const directory = await mkdtemp(join(tmpdir(), "assistant-model-providers-"));
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const environment = {
        MODEL_PROVIDER_CATALOG_DIR: directory,
        MODEL_PROVIDER_TRUST: JSON.stringify({
            keys: { test: publicKey.export({ format: "pem", type: "spki" }) },
            endpoints,
        }),
    };

    /** 测试可发布新版本，也可写入篡改或未经批准的包。 */
    const publish = async (id, version = "1.0.0", replacement = {}, tamper = false) => {
        const payload = Buffer.from(
            JSON.stringify({
                protocolVersion: 1,
                id,
                version,
                name: id,
                regions: [{ id: "cn", label: "官方服务", baseURL: endpoints[id][0] }],
                parameters:
                    id === "deepseek"
                        ? { thinking: { type: "disabled" } }
                        : { enable_thinking: false },
                ...replacement,
            }),
        );
        const file = join(directory, `${id}-${version}.modelpkg.json`);
        await writeFile(
            file,
            JSON.stringify({
                keyId: "test",
                manifest: payload.toString("base64"),
                signature: (tamper ? Buffer.alloc(64) : sign(null, payload, privateKey)).toString(
                    "base64",
                ),
            }),
        );
        return file;
    };

    await publish("deepseek");
    await publish("qwen");
    return { environment, publish, close: () => rm(directory, { recursive: true, force: true }) };
}

/** 通过实际注册表生命周期安装两个测试供应商。 */
export async function installTestProviders(registry, principal = admin) {
    for (const id of ["deepseek", "qwen"]) {
        const { available, revision } = await registry.list(principal);
        const { digest } = available.find((item) => item.id === id);
        await registry.change(
            { id, action: "install", digest, revision },
            principal,
            async () => false,
        );
    }
    return registry;
}

/** 创建并安装内存供应商，单元测试结束后清理本地目录。 */
export async function testProviders() {
    const fixture = await createProviderFixture();
    try {
        return await installTestProviders(new ModelProviderRegistry(fixture.environment));
    } finally {
        await fixture.close();
    }
}
