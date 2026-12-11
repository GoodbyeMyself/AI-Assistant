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
            "ae1f48f296fcb88c894d7ba3dd594b45569e3b21cce04fb01dfd55050879dc4d",
        "data-metadata/get_workbench_overview.yaml":
            "435a4455a7bad5f0c6535559136009aaf71bc590a88fea3e7014e500576ac498",
        "data-metadata/list_metadata_tasks.yaml":
            "873dba4e123d898f760246f570ecde601768f997150a93e74cc39f01047dbecd",
        "data-metadata/update_metadata_task.yaml":
            "669d60cd94de0dc5483c80f8a82abd6bd09ccc8340086e0cf85c4f3bd35b219a",
        "data-source/create_data_source.yaml":
            "e260b71b63a4d713c9286c863fa128cd30dc96584a7770768eeb2cdc9c83ff2d",
        "data-source/delete_data_source.yaml":
            "2e1ccd3fd19af353bffad3363ecc43f4238c9ac99992948d1b6df2c7b1d72f03",
        "data-source/get_data_source.yaml":
            "e6182e35589b0ac13fe523922937a1019e4d8571c79d2f7caeb60029a280e004",
        "data-source/list_data_sources.yaml":
            "932eeb8235158fe44909a6c81c34569bce18fe9fa4be0979d449d894538294db",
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
            "bb8708778f3d6ef94874f9e7d60acd9b86b113256719507ebd34c7ab9f4e7f23",
        "iot-collection/update_device_collection_task.yaml":
            "79c88523028bb4c3e86c0754e0f3a64affcc2b20092aa763db5ad652b7ade5b6",
        "iot-device/create_device.yaml":
            "7e2ea4614f670b032e0a4ff966a66b59b12f364b3bb736ab3157468af8105c4f",
        "iot-device/delete_device.yaml":
            "a24283780026e7eee20eda88ce2d30de9311a2130b7129b83674a9388643c183",
        "iot-device/get_device.yaml":
            "86b0f0eeddedea0ec73a8fd6407923c84254461c387e3c108548eb2507beef24",
        "iot-device/list_devices.yaml":
            "62536af8db3b7b808fa6c21f0e4e2b39fb56e620d475117721bf865757c5456e",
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
