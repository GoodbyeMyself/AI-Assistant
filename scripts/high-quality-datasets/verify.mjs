// 真实票证的只读冒烟：用 MCP SDK client 连接已部署服务，逐个调用代表性工具。
// 凭据只从环境变量读取，不写入文件、不打印。
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));

/** 读取 KEY=VALUE 形式的 env 文件，只取非空行。 */
function readEnv(file) {
    const text = readFileSync(resolve(root, file), "utf8");
    const values = {};
    for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const index = trimmed.indexOf("=");
        if (index < 0) continue;
        values[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim();
    }
    return values;
}

const secrets = readEnv("deploy/.env.secrets.local");
const token = process.env.HQD_VERIFY_TOKEN ?? secrets.HQD_VERIFY_TOKEN;
const url = process.env.HQD_VERIFY_URL ?? "http://127.0.0.1:3102/mcp";

if (!token) {
    console.error("缺少票证：请设置 HQD_VERIFY_TOKEN（或写入 deploy/.env.secrets.local）。");
    process.exit(2);
}

// 只选无必填入参的只读工具，覆盖全部业务域；依赖真实 ID 的工具由业务页面手工验证，不纳入自动冒烟。
const SAMPLES = [
    ["list_projects", { pageSize: 1 }],
    ["list_datasets", { pageSize: 1 }],
    ["list_data_sources", { pageSize: 1 }],
    ["list_collection_tasks", { pageSize: 1 }],
    ["list_preprocess_tasks", { pageSize: 1 }],
    ["list_sample_processing_tasks", { pageSize: 1 }],
    ["list_work_packages", { pageSize: 1 }],
    ["list_task_packages", { pageSize: 1 }],
    ["list_label_tasks", { pageSize: 1 }],
    ["list_metadata_templates", { pageSize: 1 }],
    ["list_qc_tasks", { pageSize: 1 }],
    ["list_qc_rules", { pageSize: 1 }],
    ["list_qc_rule_presets", {}],
    ["list_qc_issues", { pageSize: 1 }],
    ["get_quality_report_summary", {}],
    ["list_qc_dimensions", {}],
    ["list_workflow_categories", {}],
    ["list_workflow_spels", { pageSize: 1 }],
    ["list_my_todo_tasks", { pageSize: 1 }],
    ["list_my_done_tasks", { pageSize: 1 }],
    ["get_workbench_overview", {}],
];

const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
});

let failures = 0;
const client = new Client({ name: "hqd-verify", version: "0.1.0" });

try {
    await client.connect(transport);

    const listed = await client.listTools();
    const readOnly = listed.tools.every((tool) => tool.annotations?.readOnlyHint !== false);
    console.log(`工具数: ${listed.tools.length}，全部只读: ${readOnly ? "是" : "否"}`);
    if (!readOnly) failures += 1;

    for (const [name, args] of SAMPLES) {
        try {
            const result = await client.callTool({ name, arguments: args });
            const text = result.content?.map((item) => item.text ?? "").join("") ?? "";
            const status = result.isError ? "ERROR" : "OK";
            // 只打印结果长度与是否报错，不输出业务内容。
            console.log(`${status.padEnd(5)} ${name.padEnd(32)} ${String(text.length)} 字符`);
            if (result.isError) failures += 1;
        } catch (error) {
            console.log(`FAIL  ${name.padEnd(32)} ${error.message}`);
            failures += 1;
        }
    }
} catch (error) {
    console.error(`连接或列举失败: ${error.message}`);
    failures += 1;
} finally {
    await client.close().catch(() => undefined);
}

if (failures > 0) {
    console.error(`冒烟存在 ${failures} 项失败。`);
    process.exit(1);
}
console.log("只读冒烟全部通过。");
