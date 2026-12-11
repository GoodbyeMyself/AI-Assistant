/** Explicit approval for this reviewed deployment file only; never approves remote discovery. */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";

/** 提供governanceApprovals。 */
export async function governanceApprovals() {
    const approvedFiles = {
        "data-metadata/create_metadata_task.yaml":
            "14cddf4865d0220e55085b6ebccd26567997b0fa1cba83a076ae830b4ff4018b",
        "data-metadata/delete_metadata_task.yaml":
            "b53767167445e73736eb75955da3c259f7f2da3b88440b80ac8d8b33d5312151",
        "data-metadata/get_metadata_task.yaml":
            "c89a6261a20f418122f19f1ff7652b9de3fbead4fcee84a40a09b0249d6960ce",
        "data-metadata/get_workbench_overview.yaml":
            "23cb119a509bda5f26f4a7f05dce7515e943c63f54f1fc3b6a7f25ae264ff619",
        "data-metadata/list_metadata_tasks.yaml":
            "adfacebbcdf7b1d014debad7f8183d57c1bca4c44fea76f160bd38a915db3e5f",
        "data-metadata/update_metadata_task.yaml":
            "669d60cd94de0dc5483c80f8a82abd6bd09ccc8340086e0cf85c4f3bd35b219a",
        "data-source/create_data_source.yaml":
            "e260b71b63a4d713c9286c863fa128cd30dc96584a7770768eeb2cdc9c83ff2d",
        "data-source/delete_data_source.yaml":
            "2e1ccd3fd19af353bffad3363ecc43f4238c9ac99992948d1b6df2c7b1d72f03",
        "data-source/get_data_source.yaml":
            "b666f8bb7dc274931af2555248b526a036f934f83d8e811ef9c07825a8d2c1d6",
        "data-source/list_data_sources.yaml":
            "3177f1bd7f826e2e9e83998aaa6f52ed6d20ff1080c42eff907603a949239c01",
        "data-source/update_data_source.yaml":
            "4733add92ac5944b230148b18913903c119ff274a57aff743eb63e4b0953c515",
        "iot-collection/create_device_collection_task.yaml":
            "92ec14a674083dc22056ccc6f0356fe1df1798a1d5f112fa445114e4bf7a4906",
        "iot-collection/delete_device_collection_task.yaml":
            "a13f57982754a64e6a0d6d4b9b264282341de011e91162c483d1bc20e71d7aa0",
        "iot-collection/get_device_collection_task.yaml":
            "7bb78ab59a186afee475e524b85a40a12382aa565a434a3b769e88e61574b82c",
        "iot-collection/get_telemetry_overview.yaml":
            "9e0b4ecbc215c320748738369441b3d7aecb3c041f0a45fb3b66e9fd6f3bed6e",
        "iot-collection/list_device_collection_tasks.yaml":
            "0fbd8b99e8fe9baf546d9f9d4af22beac0a9aace953e58fe036f4786fa55d512",
        "iot-collection/update_device_collection_task.yaml":
            "79c88523028bb4c3e86c0754e0f3a64affcc2b20092aa763db5ad652b7ade5b6",
        "iot-device/create_device.yaml":
            "7e2ea4614f670b032e0a4ff966a66b59b12f364b3bb736ab3157468af8105c4f",
        "iot-device/delete_device.yaml":
            "a24283780026e7eee20eda88ce2d30de9311a2130b7129b83674a9388643c183",
        "iot-device/get_device.yaml":
            "86b0f0eeddedea0ec73a8fd6407923c84254461c387e3c108548eb2507beef24",
        "iot-device/list_devices.yaml":
            "e6d446da4d4980c4e822b58bbfd0973933b5ca196ba022ed2343de97a1d8c9ca",
        "iot-device/update_device.yaml":
            "ebee7f6cdffe465d673cb17e65129e669761aee979f7780a52261c30526c9ef8",
        // REL-P7 已审阅的设备只读预检，与创建 Schema 的 CSV 映射配套。
        "iot-device/validate_create_device.yaml":
            "c58f83139d93308c23501de11691bc0b10723dafa3fda1da5cf89eccbccbb62f",
    };
    const directory = new URL("../../mcp/governance/tools/", import.meta.url);
    const { parseToolYaml, listToolYamlFiles } =
        await import("../../mcp/governance/dist/configured-tools/load.js");
    const { fileURLToPath } = await import("node:url");
    const names = listToolYamlFiles(fileURLToPath(directory));
    if (JSON.stringify(names) !== JSON.stringify(Object.keys(approvedFiles).sort()))
        throw new Error("Unapproved microservice YAML file list.");
    const { registerConfiguredTools } =
        await import("../../mcp/governance/dist/configured-tools/register.js");
    const { McpServer } =
        await import("../../mcp/governance/node_modules/@modelcontextprotocol/server/dist/index.mjs");
    const tools = names.flatMap((name) => {
        const source = readFileSync(new URL(name, directory), "utf8");
        const digest = createHash("sha256").update(source.replaceAll("\r\n", "\n")).digest("hex");
        if (digest !== approvedFiles[name])
            throw new Error(
                "Governance YAML changed; review its explicit deployment approval first.",
            );
        return parseToolYaml(source);
    });
    if (tools.length !== 23 || new Set(tools.map((tool) => tool.name)).size !== tools.length)
        throw new Error("Unexpected business Tool list.");
    const server = new McpServer({ name: "governance-business-approval", version: "1" });
    registerConfiguredTools(server, tools);
    const client = new Client({ name: "local-deployment", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();

    /** 提供canonical。 */
    function canonical(value) {
        if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
        if (value !== null && typeof value === "object")
            return `{${Object.keys(value)
                .sort()
                .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
                .join(",")}}`;
        return JSON.stringify(value);
    }
    try {
        await Promise.all([server.connect(b), client.connect(a)]);
        const { tools: definitions } = await client.listTools();
        return definitions.map(({ name, inputSchema, outputSchema }) => ({
            toolName: name,
            schemaDigest: createHash("sha256")
                .update(canonical({ inputSchema, outputSchema }))
                .digest("hex"),
            riskLevel: tools.find((tool) => tool.name === name).risk,
        }));
    } finally {
        await client.close();
        await server.close();
    }
}
