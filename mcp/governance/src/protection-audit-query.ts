/**
 * 运维 CLI：从环境变量指定的目录查询数据脱敏审计记录，
 * 支持 SQLite（database）与历史 JSON 文件（legacy）两种存储。
 */

import { queryLegacyProtectionAudit, queryProtectionAudit } from "./audit/protection-audit.js";

try {
    const args = process.argv.slice(2);
    const values: Record<string, string> = {};

    for (let index = 0; index < args.length; index += 2) {
        const name = args[index];
        const value = args[index + 1];
        if (
            !name ||
            !["--limit", "--before", "--tool", "--status", "--from", "--to", "--storage"].includes(
                name,
            ) ||
            !value ||
            Object.hasOwn(values, name)
        ) {
            throw new Error("Invalid query arguments.");
        }
        values[name] = value;
    }

    const directory = process.env["GOVERNANCE_PROTECTION_AUDIT_DIR"];
    if (!directory) {
        throw new Error("Audit directory is not configured.");
    }

    const storage = values["--storage"] ?? "database";
    if (!["database", "legacy"].includes(storage)) {
        throw new Error("Invalid storage selection.");
    }

    // legacy 模式仅支持按文件名游标分页，不支持 status / 时间范围过滤。
    if (storage === "legacy" && (values["--status"] || values["--from"] || values["--to"])) {
        throw new Error("Unsupported legacy query.");
    }

    const status = values["--status"];
    if (status !== undefined && status !== "processed" && status !== "blocked") {
        throw new Error("Invalid status.");
    }

    const options: Parameters<typeof queryProtectionAudit>[1] = {
        limit: Number(values["--limit"] ?? "50"),
        ...(values["--before"] === undefined ? {} : { before: values["--before"] }),
        ...(values["--tool"] === undefined ? {} : { tool: values["--tool"] }),
        ...(status === undefined ? {} : { status }),
        ...(values["--from"] === undefined ? {} : { from: values["--from"] }),
        ...(values["--to"] === undefined ? {} : { to: values["--to"] }),
    };

    const output =
        storage === "legacy"
            ? queryLegacyProtectionAudit(directory, options)
            : queryProtectionAudit(directory, options);

    process.stdout.write(`${JSON.stringify(output)}\n`);
} catch {
    process.stderr.write("Audit query failed. Check configuration and arguments.\n");
    process.exitCode = 1;
}
