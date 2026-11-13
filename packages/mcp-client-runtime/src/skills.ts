/**
 * MCP Skill 目录：解析平台批准绑定、只读固定 catalog URI 与声明内文件，
 * 校验 digest/依赖 Tool/ frontmatter，禁止任意 Resource 浏览。
 */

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
    /** 经过批准目录核验的模型工具名，供 Run 按实际可用工具过滤依赖。 */
    requiredToolNames?: readonly string[];
}

/** SHA-256 十六进制摘要，用于 catalog 与单文件内容绑定校验。 */
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

/** 要求值为非数组对象，否则 Skill JSON 结构不可信。 */
const object = (value: unknown): Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error("Invalid MCP Skill metadata.");
    return value as Record<string, unknown>;
};

/** 拒绝未知顶层键，缩小 Skill metadata 注入面。 */
const keys = (value: Record<string, unknown>, expected: string[]) => {
    if (Object.keys(value).some((key) => !expected.includes(key)))
        throw new Error("Unknown MCP Skill metadata.");
};

/** Skill 名称须为 kebab-case 小写段，长度受限。 */
const id = (value: unknown): string => {
    if (typeof value !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) || value.length > 64)
        throw new Error("Invalid MCP Skill name.");
    return value;
};

/** 从环境变量或配置 JSON 解析 Skill 批准列表，含体积与条目上限。 */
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

/**
 * 按批准绑定读取并校验 Skill 文档；仅 catalog 与 catalog 声明的路径可读，
 * 依赖 Tool 须为同 server 已批准 read Tool。
 */
export async function readApprovedMcpSkills(options: {
    client: Pick<Client, "readResource">;
    approval: McpSkillApproval;
    approvedTools: readonly ApprovedMcpTool[];
    skipUnavailableDependencies?: boolean;
    assertCurrent?: () => void;
}): Promise<readonly VerifiedMcpSkill[]> {
    const { client, approval, approvedTools } = options;
    const signal = AbortSignal.timeout(15000);
    let totalBytes = 0;
    let totalFiles = 0;

    /** 单次 readResource：校验 URI 一致、纯文本、无 NUL，并累计全局读预算。 */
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

    skillEntries: for (const raw of catalog["skills"]) {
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

        // 声明依赖的 MCP Tool 必须已批准且为 read，并映射为模型 Tool 名供文档占位符替换。
        const bindings = new Map<string, string>();
        for (const toolName of entry["tools"]) {
            const tool = approvedTools.find(
                (tool) =>
                    tool.serverId === approval.serverId &&
                    tool.name === toolName &&
                    tool.riskLevel === "read",
            );
            if (typeof toolName !== "string" || bindings.has(toolName))
                throw new Error("MCP Skill dependency is not an approved read Tool.");
            if (!tool) {
                // 运行时跳过缺少当前批准工具的 Skill，其余 Skill 独立加载。
                if (options.skipUnavailableDependencies) continue skillEntries;
                throw new Error("MCP Skill dependency is not an approved read Tool.");
            }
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
                // v1 刻意限制 frontmatter 字段，禁止通过额外字段注入运行时 Tool 授权。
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
        skills.push({
            serverId: approval.serverId,
            name,
            files,
            requiredToolNames: [...bindings.values()],
        });
    }

    if (selected && [...selected].some((name) => !names.has(name)))
        throw new Error("Approved MCP Skill is missing.");
    options.assertCurrent?.();
    return skills;
}

/**
 * 管理/审查用：读取 catalog 并走与运行时相同的校验链，收集全文供 UI 展示，不授予运行时批准。
 */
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

    // 复用 readApprovedMcpSkills 校验逻辑；catalog 已读入则短路，其余 URI 走真实 read 并缓存文本。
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
