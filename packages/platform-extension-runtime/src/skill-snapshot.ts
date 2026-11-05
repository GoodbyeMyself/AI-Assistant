/**
 * Platform Skill 启动快照：从已批准扩展目录物化 Skill 到进程临时工作区，
 * 在复制前后用同一套目录预算、文档规则与 contentDigest 校验，Agent 只读快照路径。
 *
 * `inspectPlatformSkillDirectory` 供运维审批与复制后复检；`createPlatformSkillSnapshot`
 * 由 Loader 在启动时调用，失败时删除临时目录避免半初始化工作区。
 */

import { createHash } from "node:crypto";
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { PlatformExtensionSnapshot } from "./types.js";

/** 单个 Skill 目录内允许的普通文件数量上限。 */
const MAX_SKILL_FILES = 128;

/** 单个 Skill 目录内所有普通文件合计字节上限（2 MiB）。 */
const MAX_SKILL_BYTES = 2 * 1024 * 1024;

/** 遍历阶段收集到的普通文件条目，相对路径统一为 `/` 分隔供摘要计算。 */
interface SkillFile {
    readonly relativePath: string;
    readonly sourcePath: string;
    readonly size: number;
}

/**
 * 深度优先收集 Skill 目录下普通文件，限制文件数、总字节数、深度与目录数，并禁止符号链接。
 */
async function collectSkillFiles(root: string): Promise<readonly SkillFile[]> {
    const files: SkillFile[] = [];
    let totalBytes = 0;
    let directories = 0;

    /**
     * 自 root 起深度优先遍历；`directories` 统计访问的目录节点数（含 root），
     * `depth` 限制嵌套层级，防止恶意或异常目录树拖垮启动。
     */
    async function visit(current: string, depth = 0): Promise<void> {
        if (++directories > 512 || depth > 32)
            throw new Error("Platform Skill directory budget exceeded.");
        const entries = await readdir(current, { withFileTypes: true });
        // 每层目录名排序，保证遍历顺序稳定，从而 contentDigest 可复现。
        entries.sort((left, right) =>
            left.name === right.name ? 0 : left.name < right.name ? -1 : 1,
        );
        for (const entry of entries) {
            const sourcePath = path.join(current, entry.name);
            // 对最终路径 lstat，拒绝符号链接，避免通过链接指向 Skill 根外文件。
            const stats = await lstat(sourcePath);
            if (stats.isSymbolicLink())
                throw new Error("Platform Skill directories cannot contain symbolic links.");
            if (stats.isDirectory()) {
                await visit(sourcePath, depth + 1);
                continue;
            }
            if (!stats.isFile())
                throw new Error(
                    "Platform Skill directories may contain only files and directories.",
                );

            files.push({
                relativePath: path.relative(root, sourcePath).split(path.sep).join("/"),
                sourcePath,
                size: stats.size,
            });
            totalBytes += stats.size;
            // 边遍历边累计，尽早失败，避免先读入超大目录再整体拒绝。
            if (files.length > MAX_SKILL_FILES)
                throw new Error("Platform Skill contains too many files.");
            if (totalBytes > MAX_SKILL_BYTES) {
                throw new Error("Platform Skill exceeds the total size limit.");
            }
        }
    }

    await visit(root);
    // 根级 SKILL.md 是后续 frontmatter 校验与 Agent 指令入口的硬性要求。
    if (!files.some((file) => file.relativePath === "SKILL.md")) {
        throw new Error("Platform Skill must contain SKILL.md at its root.");
    }
    return Object.freeze(files);
}

/**
 * 按 collectSkillFiles 的遍历顺序，对每个文件的相对路径与内容分段更新 SHA-256。
 * 算法须与运维审批 `preparePlatformSkillDirectoryApproval` 时记录的 digest 一致。
 */
async function skillDigest(files: readonly SkillFile[]): Promise<string> {
    const hash = createHash("sha256");
    for (const file of files) {
        hash.update(file.relativePath, "utf8").update("\0", "utf8");
        const content = await readFile(file.sourcePath);
        hash.update(content).update("\0", "utf8");
    }
    return hash.digest("hex");
}

/** 校验 SKILL.md frontmatter 仅含 name、description，且 name 与 Manifest 中的 skillId 一致。 */
async function validateSkillDocument(files: readonly SkillFile[], skillId: string): Promise<void> {
    const document = files.find((file) => file.relativePath === "SKILL.md");
    if (document === undefined) throw new Error(`Platform Skill '${skillId}' is missing SKILL.md.`);
    const content = await readFile(document.sourcePath, "utf8");

    // 只接受文件开头的 --- ... --- 块；正文不参与 frontmatter 解析。
    const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
    if (frontmatter === undefined) {
        throw new Error(`Platform Skill '${skillId}' has invalid frontmatter.`);
    }

    // 按行解析简易 key:value，非完整 YAML，避免复杂类型或未授权字段进入 Skill 元数据。
    const fields = new Map<string, string>();
    for (const line of frontmatter.split(/\r?\n/)) {
        const separator = line.indexOf(":");
        if (separator <= 0) throw new Error(`Platform Skill '${skillId}' has invalid frontmatter.`);
        const key = line.slice(0, separator).trim();
        const value = line.slice(separator + 1).trim();
        if (key !== "name" && key !== "description") {
            throw new Error(
                `Platform Skill '${skillId}' has unsupported frontmatter field '${key}'.`,
            );
        }
        if (fields.has(key) || value.length === 0) {
            throw new Error(`Platform Skill '${skillId}' has invalid frontmatter field '${key}'.`);
        }
        fields.set(key, value);
    }

    // name 须与 Manifest skillId 一致，且 description 长度与 Manifest 描述预算对齐。
    const description = fields.get("description");
    if (
        fields.size !== 2 ||
        fields.get("name") !== skillId ||
        !description ||
        description.length > 500
    ) {
        throw new Error(`Platform Skill '${skillId}' frontmatter does not match its Manifest.`);
    }
}

/** 临时工作区下目录名：`{extensionId}/{skillId}`，对应返回路径 `/skills/...`。 */
function skillSnapshotName(extensionId: string, skillId: string): string {
    return `${extensionId}/${skillId}`;
}

/**
 * 对磁盘上的 Skill 目录执行与快照物化相同的校验链，返回 contentDigest 十六进制字符串。
 *
 * 用于本地 Skill 目录审批写入 manifest，以及在复制到临时目录后的二次校验。
 */
export async function inspectPlatformSkillDirectory(
    directory: string,
    skillId: string,
): Promise<string> {
    const stats = await lstat(directory);
    if (stats.isSymbolicLink() || !stats.isDirectory())
        throw new Error("Platform Skill must be an ordinary directory.");
    const files = await collectSkillFiles(directory);
    await validateSkillDocument(files, skillId);
    return skillDigest(files);
}

/**
 * 将快照中全部 Skill 复制到 `mkdtemp` 工作区，并返回 Agent 可见的虚拟路径列表。
 *
 * 无 Skill 贡献时返回空列表且 `close` 为 no-op；否则 `workspaceRoot` 指向临时根目录，
 * `skills` 为形如 `/skills/{extensionId}/{skillId}` 的只读路径。
 */
export async function createPlatformSkillSnapshot(snapshot: PlatformExtensionSnapshot): Promise<{
    readonly workspaceRoot?: string;
    readonly skills: readonly string[];
    close(): Promise<void>;
}> {
    // 将快照内各扩展 Manifest 声明的 Skill 展平为 (definition, skill) 条目，便于统一物化。
    const contributions = snapshot.approved.flatMap(({ definition }) =>
        definition.manifest.contributes.skills.map((skill) => ({ definition, skill })),
    );

    // 跨扩展全局 skill id 不可重复，避免虚拟路径与 Deep Agents Skill 注册冲突。
    const skillNames = new Set<string>();
    for (const { skill } of contributions) {
        if (skillNames.has(skill.id))
            throw new Error(`Duplicate Platform Skill name '${skill.id}'.`);
        skillNames.add(skill.id);
    }

    // 无 Skill 时不创建临时目录，避免 Loader 在无指令 Skill 场景下多余 IO。
    if (contributions.length === 0) {
        return Object.freeze({ skills: Object.freeze([]), close: () => Promise.resolve() });
    }

    const workspaceRoot = await mkdtemp(path.join(tmpdir(), "assistant-platform-extensions-"));
    const skillsRoot = path.join(workspaceRoot, "skills");
    const skillPaths: string[] = [];
    try {
        await mkdir(skillsRoot, { recursive: true });
        for (const { definition, skill } of contributions) {
            // realpath 解析扩展根与 Skill 源目录，防止 Manifest 相对路径经链接逃出扩展根。
            const extensionRoot = await realpath(definition.rootDirectory);
            const declaredSource = path.resolve(extensionRoot, skill.path);
            const declaredStats = await lstat(declaredSource);
            if (declaredStats.isSymbolicLink()) {
                throw new Error(`Platform Skill '${skill.id}' path cannot be a symbolic link.`);
            }
            const source = await realpath(declaredSource);
            const sourceRelativeToExtension = path.relative(extensionRoot, source);

            // manifest 解析阶段已做相对路径校验；此处再次确认 realpath 后仍落在扩展根内。
            if (
                sourceRelativeToExtension.length === 0 ||
                sourceRelativeToExtension.startsWith(`..${path.sep}`) ||
                path.isAbsolute(sourceRelativeToExtension)
            ) {
                throw new Error(
                    `Platform Skill '${skill.id}' resolves outside its extension root.`,
                );
            }
            const stats = await lstat(source);
            if (!stats.isDirectory())
                throw new Error(`Platform Skill '${skill.id}' must be a directory.`);

            const files = await collectSkillFiles(source);
            await validateSkillDocument(files, skill.id);

            // 源目录内容须与 Manifest 中审批绑定的 contentDigest 一致，否则拒绝启动。
            if ((await skillDigest(files)) !== skill.contentDigest) {
                throw new Error(
                    `Platform Skill content drift for '${definition.manifest.id}/${skill.id}'.`,
                );
            }
            const snapshotName = skillSnapshotName(definition.manifest.id, skill.id);
            const destination = path.join(skillsRoot, snapshotName);

            // 按 collectSkillFiles 的相对路径镜像复制，保持快照树与 digest 计算时一致。
            for (const file of files) {
                const target = path.join(destination, ...file.relativePath.split("/"));
                await mkdir(path.dirname(target), { recursive: true });
                await copyFile(file.sourcePath, target);
            }

            // 复制完成后再次校验摘要，避免复制过程中内容被篡改；Agent 只读取该快照目录。
            if (
                (await inspectPlatformSkillDirectory(destination, skill.id)) !== skill.contentDigest
            )
                throw new Error("Platform Skill snapshot content drift during copying.");

            // 返回给运行时的虚拟路径，由 Deep Agents 工作区映射到 skillsRoot 下实体目录。
            skillPaths.push(`/skills/${snapshotName}`);
        }

        return Object.freeze({
            workspaceRoot,
            skills: Object.freeze(skillPaths),
            close: () => rm(workspaceRoot, { recursive: true, force: true }),
        });
    } catch (error) {
        // 任一 Skill 物化失败时删除整个临时工作区，不向 Agent 暴露部分复制的 Skill。
        await rm(workspaceRoot, { recursive: true, force: true });
        throw error;
    }
}
