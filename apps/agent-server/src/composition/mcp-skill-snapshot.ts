/** Run 级 MCP Skill 快照与权限投影，供 Agent 输入 metadata 使用。 */

import { copyFile, lstat, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FilesystemPermission } from "deepagents";
import type { VerifiedMcpSkill } from "@assistant/mcp-client-runtime";

export const runSkillPermissions: readonly FilesystemPermission[] = [
    { operations: ["read"], paths: ["/skills", "/skills/**"], mode: "allow" },
    { operations: ["read", "write"], paths: ["/**"], mode: "deny" },
];

/** Per-Run workspace: never place one user's MCP documents in the global platform snapshot. */
export async function createRunSkillSnapshot(options: {
    mcpSkills: readonly VerifiedMcpSkill[];
    workspaceRoot?: string;
    skills?: readonly string[];
}): Promise<{ workspaceRoot: string; skills: string[]; close(): Promise<void> }> {
    const root = await mkdtemp(path.join(tmpdir(), "assistant-run-skills-"));
    const names = new Set<string>();
    const skills: string[] = [];
    let files = 0;
    let bytes = 0;
    try {
        /** 复制当前状态。 */
        const copy = async (source: string, target: string, depth = 0): Promise<void> => {
            const stat = await lstat(source);
            if (stat.isSymbolicLink() || depth > 32)
                throw new Error("Invalid platform Skill snapshot source.");
            if (stat.isDirectory()) {
                await mkdir(target, { recursive: true, mode: 0o700 });
                for (const entry of await readdir(source))
                    await copy(path.join(source, entry), path.join(target, entry), depth + 1);
            } else {
                if (!stat.isFile() || ++files > 512 || (bytes += stat.size) > 4194304)
                    throw new Error("Run Skill budget exceeded.");
                await copyFile(source, target);
            }
        };
        for (const virtual of options.skills ?? []) {
            if (!options.workspaceRoot || !/^\/skills\/[a-z0-9._-]+\/[a-z0-9-]+$/.test(virtual))
                throw new Error("Unsupported platform Skill snapshot path.");
            const name = path.posix.basename(virtual);
            if (names.has(name)) throw new Error("Duplicate Skill name.");
            names.add(name);
            await copy(
                path.join(options.workspaceRoot, virtual.slice(1)),
                path.join(root, virtual.slice(1)),
            );
            skills.push(virtual);
        }
        for (const skill of options.mcpSkills) {
            if (
                !/^[a-z0-9][a-z0-9._-]{1,63}$/.test(skill.serverId) ||
                !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(skill.name)
            )
                throw new Error("Invalid MCP Skill snapshot identity.");
            if (names.has(skill.name)) throw new Error("MCP and platform Skill names conflict.");
            names.add(skill.name);
            const virtual = `/skills/mcp-${skill.serverId}/${skill.name}`;
            for (const file of skill.files) {
                if (
                    !file.path
                        .split("/")
                        .every((part) => /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(part)) ||
                    !file.path.endsWith(".md")
                )
                    throw new Error("Invalid MCP Skill snapshot path.");
                if (++files > 512 || (bytes += Buffer.byteLength(file.text)) > 4194304)
                    throw new Error("Run Skill budget exceeded.");
                const target = path.join(root, virtual.slice(1), file.path);
                await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
                await writeFile(target, file.text, { mode: 0o400, flag: "wx" });
            }
            skills.push(virtual);
        }
        return {
            workspaceRoot: root,
            skills,
            close: () => rm(root, { recursive: true, force: true }),
        };
    } catch (error) {
        await rm(root, { recursive: true, force: true });
        throw error;
    }
}
