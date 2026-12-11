/**
 * 平台扩展 Manifest 的 Zod 校验、规范 JSON 摘要，以及定义与 Manifest 声明的一致性检查。
 */

import { createHash } from "node:crypto";
import path from "node:path";

import { z } from "zod";

import type {
    PlatformExtensionDefinition,
    PlatformExtensionManifest,
    PlatformJsonObjectSchema,
} from "./types.js";

const identifierSchema = z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/);
const toolNameSchema = z.string().regex(/^[a-z][a-z0-9_-]{1,63}$/);
const permissionSchema = z.string().regex(/^platform:[a-z0-9][a-z0-9:_-]{1,95}$/);
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);

const manifestSchema = z
    .object({
        id: identifierSchema,
        version: z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/),
        apiVersion: z.literal("1"),
        description: z.string().min(1).max(500),
        contributes: z
            .object({
                tools: z.array(
                    z
                        .object({
                            name: toolNameSchema,
                            riskLevel: z.literal("read"),
                            requiredPermissions: z.array(permissionSchema).max(32),
                        })
                        .strict(),
                ),
                skills: z.array(
                    z
                        .object({
                            id: identifierSchema,
                            path: z.string().min(1).max(240),
                            contentDigest: digestSchema,
                            allowedTools: z.array(z.string().min(1).max(128)).max(64),
                        })
                        .strict(),
                ),
            })
            .strict(),
    })
    .strict();

/** 判断值是否为非 null 的普通对象（非数组）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 将 JSON 值序列化为键排序后的确定性字符串，供 Manifest 摘要计算使用。
 */
function canonicalJson(value: unknown): string {
    if (value === null || typeof value === "string" || typeof value === "boolean") {
        return JSON.stringify(value);
    }
    if (typeof value === "number") {
        if (!Number.isFinite(value))
            throw new Error("Extension manifest contains a non-finite number.");
        return JSON.stringify(value);
    }
    if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
    if (isRecord(value)) {
        return `{${Object.keys(value)
            .sort()
            .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
            .join(",")}}`;
    }
    throw new Error(`Extension manifest contains a non-JSON value of type '${typeof value}'.`);
}

/** 校验 Tool inputSchema 为 type=object 的 JSON Schema，且内容可规范序列化。 */
function requireObjectSchema(value: unknown, label: string): PlatformJsonObjectSchema {
    if (!isRecord(value) || value["type"] !== "object") {
        throw new Error(`${label} must be an object JSON Schema.`);
    }
    canonicalJson(value);
    return value as PlatformJsonObjectSchema;
}

/** 拒绝列表中出现重复标识，避免 Manifest 或实现层同名冲突。 */
function assertUnique(values: readonly string[], label: string): void {
    const seen = new Set<string>();
    for (const value of values) {
        if (seen.has(value)) throw new Error(`Duplicate ${label} '${value}'.`);
        seen.add(value);
    }
}

/** 技能路径须相对扩展根目录且解析后不得逃出根目录（目录遍历防护）。 */
function validateSkillPath(rootDirectory: string, skillPath: string, skillId: string): void {
    if (path.isAbsolute(skillPath)) {
        throw new Error(`Platform Skill '${skillId}' path must be relative.`);
    }
    const root = path.resolve(rootDirectory);
    const resolved = path.resolve(root, skillPath);
    if (resolved === root || !resolved.startsWith(`${root}${path.sep}`)) {
        throw new Error(`Platform Skill '${skillId}' path escapes its extension root.`);
    }
}

/**
 * 解析并冻结扩展导出对象：Manifest 结构、Tool 实现与声明、Skill 路径与 allowedTools 引用均须一致。
 */
export function parsePlatformExtensionDefinition(value: unknown): PlatformExtensionDefinition {
    if (!isRecord(value)) throw new Error("Platform extension export must be an object.");
    const manifest = manifestSchema.parse(value["manifest"]) as PlatformExtensionManifest;
    const rootDirectory = value["rootDirectory"];
    const tools = value["tools"];
    if (typeof rootDirectory !== "string" || !path.isAbsolute(rootDirectory)) {
        throw new Error(`Platform extension '${manifest.id}' rootDirectory must be absolute.`);
    }
    if (!Array.isArray(tools)) {
        throw new Error(`Platform extension '${manifest.id}' tools must be an array.`);
    }
    const toolValues: readonly unknown[] = tools;

    assertUnique(
        manifest.contributes.tools.map((tool) => tool.name),
        "Platform Tool manifest",
    );
    assertUnique(
        manifest.contributes.skills.map((skill) => skill.id),
        "Platform Skill manifest",
    );

    // Skill 引用的 allowedTools 必须是 Manifest 中已声明 Tool 对应的模型侧工具名。
    const declaredModelToolNames = new Set(
        manifest.contributes.tools.map((tool) =>
            `platform_${manifest.id}_${tool.name}`.replaceAll(/[^a-zA-Z0-9_-]/g, "_"),
        ),
    );
    for (const skill of manifest.contributes.skills) {
        for (const allowedTool of skill.allowedTools) {
            if (!declaredModelToolNames.has(allowedTool)) {
                throw new Error(
                    `Platform Skill '${skill.id}' references undeclared Tool '${allowedTool}'.`,
                );
            }
        }
    }

    const implementationByName = new Map<string, PlatformExtensionDefinition["tools"][number]>();
    const validatedTools: PlatformExtensionDefinition["tools"][number][] = [];
    for (const tool of toolValues) {
        if (!isRecord(tool) || typeof tool["name"] !== "string") {
            throw new Error(
                `Platform extension '${manifest.id}' has an invalid Tool implementation.`,
            );
        }
        if (implementationByName.has(tool["name"])) {
            throw new Error(`Duplicate Platform Tool implementation '${tool["name"]}'.`);
        }
        if (typeof tool["description"] !== "string" || tool["description"].length > 1_000) {
            throw new Error(`Platform Tool '${tool["name"]}' has an invalid description.`);
        }
        requireObjectSchema(tool["inputSchema"], `Platform Tool '${tool["name"]}' inputSchema`);
        if (typeof tool["execute"] !== "function") {
            throw new Error(`Platform Tool '${tool["name"]}' execute must be a function.`);
        }
        const validatedTool = tool as unknown as PlatformExtensionDefinition["tools"][number];
        implementationByName.set(tool["name"], validatedTool);
        validatedTools.push(validatedTool);
    }

    // Manifest 声明的每个 Tool 必须有且仅有一个实现，不允许未声明或多余实现。
    for (const declared of manifest.contributes.tools) {
        if (!implementationByName.delete(declared.name)) {
            throw new Error(`Platform Tool '${declared.name}' is declared but not implemented.`);
        }
    }
    if (implementationByName.size > 0) {
        throw new Error(
            `Undeclared Platform Tool implementation '${implementationByName.keys().next().value}'.`,
        );
    }

    for (const skill of manifest.contributes.skills) {
        validateSkillPath(rootDirectory, skill.path, skill.id);
    }

    return Object.freeze({
        manifest,
        rootDirectory: path.resolve(rootDirectory),
        tools: Object.freeze(validatedTools),
    });
}

/** 对已通过 schema 的 Manifest 计算 SHA-256 十六进制摘要，用于审批绑定与漂移检测。 */
export function createPlatformExtensionManifestDigest(manifest: PlatformExtensionManifest): string {
    const parsed = manifestSchema.parse(manifest);
    return createHash("sha256").update(canonicalJson(parsed), "utf8").digest("hex");
}
