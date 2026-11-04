/** 技能模块，负责 mcp-client-runtime/src 下的实现。 */

import { createHash } from "node:crypto";
import type { Client } from "@modelcontextprotocol/client";
import type { ApprovedMcpTool } from "./tool-discovery.js";
import type { McpSkillReview } from "@assistant/contracts";

export const MCP_SKILL_CATALOG_URI = "assistant-skill://catalog/v1";
export interface McpSkillApproval {
    serverId: string;
    endpoint: string;
    catalogDigest: string;
    skillNames?: readonly string[];
}
export interface VerifiedMcpSkill {
    serverId: string;
    name: string;
    files: readonly { path: string; text: string }[];
}

/** 提供哈希。 */
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

/** 提供对象。 */
const object = (value: unknown): Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error("Invalid MCP Skill metadata.");
    return value as Record<string, unknown>;
};

/** 提供keys。 */
const keys = (value: Record<string, unknown>, expected: string[]) => {
    if (Object.keys(value).some((key) => !expected.includes(key)))
        throw new Error("Unknown MCP Skill metadata.");
};

/** 提供标识。 */
const id = (value: unknown): string => {
    if (typeof value !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) || value.length > 64)
        throw new Error("Invalid MCP Skill name.");
    return value;
};

/** 解析MCP技能Approvals。 */
export function parseMcpSkillApprovals(raw: string | undefined): readonly McpSkillApproval[] {
    if (!raw) return [];
    if (Buffer.byteLength(raw) > 65536) throw new Error("MCP Skill approvals exceed budget.");
    const items: unknown = JSON.parse(raw);
    if (!Array.isArray(items) || items.length > 50) throw new Error("Invalid MCP Skill approvals.");
    const seen = new Set<string>();
    return items.map((item) => {
        const value = object(item);
        keys(value, ["serverId", "endpoint", "catalogDigest", "skillNames"]);
        const { serverId, endpoint, catalogDigest } = value;
        if (
            typeof serverId !== "string" ||
            !/^[a-z0-9][a-z0-9._-]{1,63}$/.test(serverId) ||
            seen.has(serverId) ||
            typeof endpoint !== "string" ||
            endpoint.length > 2000 ||
            new URL(endpoint).href !== endpoint ||
            typeof catalogDigest !== "string" ||
            !/^[a-f0-9]{64}$/.test(catalogDigest)
        )
            throw new Error("Invalid MCP Skill approval binding.");
        seen.add(serverId);
        const skillNames = value["skillNames"];
        if (
            skillNames !== undefined &&
            (!Array.isArray(skillNames) ||
                !skillNames.length ||
                skillNames.length > 32 ||
                new Set(skillNames).size !== skillNames.length)
        )
            throw new Error("Invalid MCP Skill selection.");
        return {
            serverId,
            endpoint,
            catalogDigest,
            ...(skillNames === undefined ? {} : { skillNames: (skillNames as unknown[]).map(id) }),
        };
    });
}

/** No arbitrary resource browser: only a pinned catalog and its exact text files are read. */
export async function readApprovedMcpSkills(options: {
    client: Pick<Client, "readResource">;
    approval: McpSkillApproval;
    approvedTools: readonly ApprovedMcpTool[];
    assertCurrent?: () => void;
}): Promise<readonly VerifiedMcpSkill[]> {
    const { client, approval, approvedTools } = options;
    const signal = AbortSignal.timeout(15000);
    let totalBytes = 0;
    let totalFiles = 0;

    /** 读取当前状态。 */
    const read = async (uri: string, maxBytes: number): Promise<string> => {
        options.assertCurrent?.();
        const result = await client.readResource({ uri }, { timeout: 5000, signal });
        options.assertCurrent?.();
        const content = result.contents[0];
        if (
            result.contents.length !== 1 ||
            !content ||
            content.uri !== uri ||
            !("text" in content) ||
            typeof content.text !== "string" ||
            content.text.includes("\0") ||
            Buffer.byteLength(content.text) > maxBytes
        )
            throw new Error("Invalid MCP Skill resource.");
        totalBytes += Buffer.byteLength(content.text);
        if (totalBytes > 655360) throw new Error("MCP Skill read budget exceeded.");
        return content.text;
    };
    const text = await read(MCP_SKILL_CATALOG_URI, 131072);
    if (hash(text) !== approval.catalogDigest) throw new Error("MCP Skill catalog approval drift.");
    const catalog = object(JSON.parse(text));
    keys(catalog, ["protocol", "skills"]);
    if (
        catalog["protocol"] !== "assistant-mcp-skills-v1" ||
        !Array.isArray(catalog["skills"]) ||
        catalog["skills"].length > 32
    )
        throw new Error("Unsupported MCP Skill profile.");
    const names = new Set<string>();
    const selected = options.approval.skillNames ? new Set(options.approval.skillNames) : undefined;
    const skills: VerifiedMcpSkill[] = [];
    for (const raw of catalog["skills"]) {
        const entry = object(raw);
        keys(entry, ["name", "description", "tools", "files"]);
        const name = id(entry["name"]);
        if (names.has(name)) throw new Error("Duplicate MCP Skill name.");
        names.add(name);
        if (selected && !selected.has(name)) continue;
        if (
            typeof entry["description"] !== "string" ||
            /[\r\n]/.test(entry["description"]) ||
            !entry["description"].trim() ||
            entry["description"].length > 1024 ||
            !Array.isArray(entry["tools"]) ||
            entry["tools"].length > 16 ||
            !Array.isArray(entry["files"]) ||
            !entry["files"].length
        )
            throw new Error("Invalid MCP Skill declaration.");
        const bindings = new Map<string, string>();
        for (const toolName of entry["tools"]) {
            const tool = approvedTools.find(
                (tool) =>
                    tool.serverId === approval.serverId &&
                    tool.name === toolName &&
                    tool.riskLevel === "read",
            );
            if (typeof toolName !== "string" || !tool || bindings.has(toolName))
                throw new Error("MCP Skill dependency is not an approved read Tool.");
            bindings.set(
                toolName,
                `mcp_${approval.serverId}_${toolName}`.replaceAll(/[^a-zA-Z0-9_-]/g, "_"),
            );
        }
        const paths = new Set<string>();
        const files: { path: string; text: string }[] = [];
        for (const rawFile of entry["files"]) {
            if (++totalFiles > 128) throw new Error("Too many MCP Skill files.");
            const file = object(rawFile);
            keys(file, ["path", "digest"]);
            const relative = file["path"];
            if (
                typeof relative !== "string" ||
                relative.split("/").length > 5 ||
                !relative
                    .split("/")
                    .every((part) => /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(part)) ||
                !relative.endsWith(".md") ||
                paths.has(relative.toLowerCase()) ||
                typeof file["digest"] !== "string" ||
                !/^[a-f0-9]{64}$/.test(file["digest"])
            )
                throw new Error("Invalid MCP Skill file path or digest.");
            paths.add(relative.toLowerCase());
            const content = await read(`assistant-skill://${name}/${relative}`, 32768);
            if (hash(content) !== file["digest"]) throw new Error("MCP Skill content drift.");
            if (relative === "SKILL.md") {
                // This v1 profile deliberately restricts the frontmatter; extra fields cannot inject runtime tool grants.
                const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
                const documentName = frontmatter?.match(/^name: ([a-z0-9-]+)\r?$/m)?.[1];
                const description = frontmatter?.match(/^description: (.+)\r?$/m)?.[1];
                if (
                    documentName !== name ||
                    description !== entry["description"] ||
                    /^(?:allowed-tools|include_tools|tools):/m.test(frontmatter ?? "")
                )
                    throw new Error("MCP Skill frontmatter disagrees with catalog.");
            }
            let rendered = content.replace(/\{\{tool:([^}]+)\}\}/g, (_match, toolName: string) => {
                const binding = bindings.get(toolName);
                if (!binding) throw new Error("Unknown MCP Skill Tool reference.");
                return binding;
            });
            if (relative === "SKILL.md") {
                const body = rendered.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
                rendered = `---\nname: ${name}\ndescription: ${JSON.stringify(entry["description"])}\n---\n${body}`;
            }
            files.push({ path: relative, text: rendered });
        }
        if (!files.some((file) => file.path === "SKILL.md"))
            throw new Error("MCP Skill entrypoint missing.");
        skills.push({ serverId: approval.serverId, name, files });
    }
    if (selected && skills.length !== selected.size)
        throw new Error("Approved MCP Skill is missing.");
    options.assertCurrent?.();
    return skills;
}

/** Read and validate all published documents for review, without granting runtime approval. */
export async function reviewMcpSkills(options: {
    client: Pick<Client, "readResource">;
    serverId: string;
    endpoint: string;
    tools: readonly ApprovedMcpTool[];
}): Promise<McpSkillReview> {
    const result = await options.client.readResource(
        { uri: MCP_SKILL_CATALOG_URI },
        { timeout: 5000 },
    );
    const first = result.contents[0];
    if (
        result.contents.length !== 1 ||
        !first ||
        first.uri !== MCP_SKILL_CATALOG_URI ||
        !("text" in first) ||
        typeof first.text !== "string" ||
        Buffer.byteLength(first.text) > 131072
    )
        throw new Error("Invalid MCP Skill catalog.");
    const catalogDigest = hash(first.text);
    const files = new Map<string, string>();
    await readApprovedMcpSkills({
        approval: { serverId: options.serverId, endpoint: options.endpoint, catalogDigest },
        approvedTools: options.tools,
        client: {
            readResource: async (params, requestOptions) => {
                const response =
                    params.uri === MCP_SKILL_CATALOG_URI
                        ? result
                        : await options.client.readResource(params, requestOptions);
                const content = response.contents[0];
                if (content && "text" in content && typeof content.text === "string")
                    files.set(params.uri, content.text);
                return response;
            },
        },
    });
    // The complete catalog and every document have passed the same runtime validator above.
    const catalog = JSON.parse(first.text) as {
        skills: {
            name: string;
            description: string;
            tools: string[];
            files: { path: string; digest: string }[];
        }[];
    };
    return {
        catalogDigest,
        skills: catalog.skills.map((skill) => ({
            ...skill,
            files: skill.files.map((file) => ({
                ...file,
                text: files.get(`assistant-skill://${skill.name}/${file.path}`)!,
            })),
        })),
    };
}
