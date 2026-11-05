/** 加载与注册 Product A 的业务技能资源。 */

import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseDocument } from "yaml";
import { z } from "zod";

export const SKILL_CATALOG_URI = "assistant-skill://catalog/v1";
const nameSchema = z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .max(64);
const metadataSchema = z
    .object({
        name: nameSchema,
        description: z.string().trim().min(1).max(1024),
        metadata: z
            .object({ tools: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/)).max(16) })
            .strict(),
    })
    .strict();
export interface ProductASkillCatalog {
    text: string;
    digest: string;
    files: readonly { uri: string; text: string }[];
}

/** 提供哈希。 */
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

/** 提供目录WithoutLinks。 */
function directoryWithoutLinks(directory: string): void {
    let current = resolve(directory);
    while (true) {
        const stat = lstatSync(current);
        if (stat.isSymbolicLink() || !stat.isDirectory())
            throw new Error("Invalid Skill directory.");
        const parent = dirname(current);
        if (parent === current) break;
        current = parent;
    }
}

/** Reviewed text only. No executable scripts, external URLs or dynamically generated business data. */
export function loadProductASkills(
    directory = process.env["PRODUCT_A_MCP_SKILLS_DIR"],
): ProductASkillCatalog {
    const files: { uri: string; text: string }[] = [];
    const skills: {
        name: string;
        description: string;
        tools: string[];
        files: { path: string; digest: string }[];
    }[] = [];
    let total = 0;
    let directories = 0;
    if (directory !== undefined) {
        directoryWithoutLinks(directory);
        const entries = readdirSync(directory).sort();
        if (entries.length > 32) throw new Error("Too many Skills.");
        for (const name of entries) {
            nameSchema.parse(name);
            const root = join(directory, name);
            directoryWithoutLinks(root);
            const paths: string[] = [];

            /** 提供visit。 */
            const visit = (relative: string, depth: number) => {
                if (++directories > 128 || depth > 4)
                    throw new Error("Skill directory is too deep.");
                for (const child of readdirSync(join(root, relative)).sort()) {
                    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(child))
                        throw new Error("Invalid Skill path.");
                    const path = relative ? `${relative}/${child}` : child;
                    const stat = lstatSync(join(root, path));
                    if (stat.isSymbolicLink())
                        throw new Error("Skill symbolic links are forbidden.");
                    if (stat.isDirectory()) visit(path, depth + 1);
                    else {
                        if (
                            !stat.isFile() ||
                            !path.endsWith(".md") ||
                            stat.size > 32768 ||
                            ++total > 128
                        )
                            throw new Error("Invalid or excessive Skill files.");
                        paths.push(path);
                    }
                }
            };
            visit("", 0);
            if (!paths.includes("SKILL.md")) throw new Error("Skill requires SKILL.md.");
            const contents = paths.sort().map((path) => {
                const text = readFileSync(join(root, path), "utf8");
                if (Buffer.byteLength(text) > 32768 || text.includes("\0"))
                    throw new Error("Invalid Skill text.");
                files.push({ uri: `assistant-skill://${name}/${path}`, text });
                return { path, digest: hash(text) };
            });
            const source = files.find(
                (file) => file.uri === `assistant-skill://${name}/SKILL.md`,
            )!.text;
            const frontmatter = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
            if (!frontmatter) throw new Error("Skill frontmatter is required.");
            const document = parseDocument(frontmatter, { uniqueKeys: true, schema: "core" });
            if (document.errors.length) throw new Error("Invalid Skill frontmatter.");
            const metadata = metadataSchema.parse(document.toJS({ maxAliasCount: 0 }));
            if (
                metadata.name !== name ||
                new Set(metadata.metadata.tools).size !== metadata.metadata.tools.length
            )
                throw new Error("Skill name or dependencies are invalid.");
            skills.push({
                name,
                description: metadata.description,
                tools: metadata.metadata.tools,
                files: contents,
            });
        }
    }
    if (files.reduce((sum, file) => sum + Buffer.byteLength(file.text), 0) > 524288)
        throw new Error("Skill content budget exceeded.");
    const text = JSON.stringify({ protocol: "assistant-mcp-skills-v1", skills });
    return { text, digest: hash(text), files };
}
