/**
 * 从部署目录加载 YAML Tool 定义，校验 HTTP 方法/风险等级、
 * Schema 子集、路径占位符映射及脱敏规则与 outputSchema 的一致性。
 */

import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseDocument } from "yaml";
import { z } from "zod";
import { compileSchema, toolDefinition, type ConfiguredTool } from "./schema.js";
import { validateProtectionRules } from "../security/data-protection.js";

/** 解析单份 Tool YAML（大小与 alias 数量受限）。 */
export function parseToolYaml(source: string): ConfiguredTool[] {
    if (Buffer.byteLength(source) > 262144) throw new Error("YAML exceeds 256 KiB.");
    const document = parseDocument(source, { uniqueKeys: true, schema: "core" });
    if (document.errors.length) throw new Error("Invalid YAML configuration.");
    const config = z
        .object({ version: z.literal(1), tools: z.array(toolDefinition).min(1).max(64) })
        .strict()
        .parse(document.toJS({ maxAliasCount: 0 }));
    for (const tool of config.tools) {
        if (
            (tool.risk === "read" && ["PUT", "DELETE"].includes(tool.request.method)) ||
            (tool.risk === "write" && !["POST", "PUT"].includes(tool.request.method)) ||
            (tool.risk === "destructive" && tool.request.method !== "DELETE") ||
            (tool.request.mergeFrom && (tool.request.method !== "PUT" || tool.risk !== "write"))
        )
            throw new Error("HTTP method and Tool risk disagree.");
        if (tool.risk !== "read" && !tool.response.successPath)
            throw new Error("Writes require a business success marker.");
        const input = compileSchema(tool.inputSchema);
        compileSchema(tool.response.outputSchema);
        validateProtectionRules(tool.response.outputSchema, tool.response.protection);
        if (
            !(input instanceof z.ZodObject) ||
            !(compileSchema(tool.response.outputSchema) instanceof z.ZodObject)
        )
            throw new Error("Tool input/output roots must be objects.");
        const fields = Object.keys(input.shape);
        const reserved =
            /^(user_?id|subject_?id|tenant_?id|token|authorization|permissions?|verified)$/i;
        if (fields.some((key) => reserved.test(key)))
            throw new Error("Identity fields are forbidden.");
        const placeholders = [...tool.request.path.matchAll(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g)].map(
            (m) => m[1]!,
        );
        if (
            tool.request.path.replace(/\{[a-zA-Z][a-zA-Z0-9_]*\}/g, "").match(/[{}]/) ||
            placeholders.some((key) => !Object.hasOwn(tool.request.pathParams, key)) ||
            Object.keys(tool.request.pathParams).some((key) => !placeholders.includes(key))
        )
            throw new Error("Path placeholders and mappings must match.");
        for (const map of [tool.request.pathParams, tool.request.query, tool.request.body]) {
            if (
                Object.entries(map).some(
                    ([key, value]) => reserved.test(key) || !fields.includes(value),
                )
            )
                throw new Error("Invalid request mapping.");
        }
        if (
            ["GET", "DELETE"].includes(tool.request.method) &&
            Object.keys(tool.request.body).length
        )
            throw new Error("GET cannot have a body.");
    }
    return config.tools;
}

/** 枚举根目录 YAML 及一层服务子目录下的 YAML，禁止跟随符号链接。 */
export function listToolYamlFiles(directory: string): string[] {
    const names: string[] = [];
    for (const entry of readdirSync(directory).sort()) {
        const path = resolve(directory, entry);
        const stat = lstatSync(path);
        if (stat.isSymbolicLink())
            throw new Error("Symbolic links are not allowed in tool configuration.");
        if (stat.isFile() && /\.ya?ml$/i.test(entry)) names.push(entry);
        else if (stat.isDirectory()) {
            for (const child of readdirSync(path).sort()) {
                const childStat = lstatSync(join(path, child));
                if (childStat.isSymbolicLink() || childStat.isDirectory())
                    throw new Error("Invalid nested tool configuration.");
                if (childStat.isFile() && /\.ya?ml$/i.test(child)) names.push(`${entry}/${child}`);
            }
        }
    }
    if (names.length > 128) throw new Error("Too many YAML files.");
    return names.sort();
}

/** 读取 `GOVERNANCE_MCP_TOOLS_DIR`；未配置则返回空列表（无业务 Tool）。 */
export function loadConfiguredTools(
    directory = process.env["GOVERNANCE_MCP_TOOLS_DIR"],
): ConfiguredTool[] {
    if (directory === undefined) return [];
    const names = listToolYamlFiles(directory);
    const tools = names.flatMap((name) => {
        const path = resolve(directory, name);
        const stat = lstatSync(path);
        if (!stat.isFile() || stat.size > 262144) throw new Error("Invalid YAML file.");
        return parseToolYaml(readFileSync(path, "utf8"));
    });
    if (tools.length > 128 || new Set(tools.map((tool) => tool.name)).size !== tools.length)
        throw new Error("Duplicate or excessive configured Tools.");
    return tools;
}
