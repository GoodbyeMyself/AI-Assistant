/** 技能目录模块，负责 platform-extension-runtime/src 下的实现。 */

import { lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";

import {
    createPlatformExtensionManifestDigest,
    parsePlatformExtensionDefinition,
} from "./manifest.js";
import { inspectPlatformSkillDirectory } from "./skill-snapshot.js";
import type {
    PlatformExtensionApproval,
    PlatformExtensionDefinition,
    PlatformExtensionManifest,
} from "./types.js";

const DIRECTORY_ID = "local-platform-skills";
const MAX_SKILLS = 32;

/** Local deployment input, never a model-supplied path or public upload target. */
async function checkedDirectory(directory: string): Promise<string> {
    const root = path.resolve(directory);
    let current = path.parse(root).root;
    for (const segment of root.slice(current.length).split(path.sep).filter(Boolean)) {
        current = path.join(current, segment);
        const stats = await lstat(current);
        if (stats.isSymbolicLink() || !stats.isDirectory())
            throw new Error("Platform Skill directory ancestors must be ordinary directories.");
    }
    return root;
}

/** 读取Metadata。 */
async function readMetadata(root: string, name: string): Promise<unknown> {
    const file = path.join(root, name);
    const stats = await lstat(file);
    if (stats.isSymbolicLink() || !stats.isFile() || stats.size > 128 * 1024)
        throw new Error("Invalid platform Skill directory metadata.");
    const content = await readFile(file, "utf8");
    if (Buffer.byteLength(content, "utf8") > 128 * 1024)
        throw new Error("Platform Skill directory metadata exceeds its budget.");
    return JSON.parse(content) as unknown;
}

/** 读取平台技能目录。 */
export async function readPlatformSkillDirectory(directory: string): Promise<{
    definition: PlatformExtensionDefinition;
    approval: PlatformExtensionApproval;
}> {
    const root = await checkedDirectory(directory);
    const definition = parsePlatformExtensionDefinition({
        rootDirectory: root,
        manifest: await readMetadata(root, "manifest.json"),
        tools: [],
    });
    if (
        definition.manifest.id !== DIRECTORY_ID ||
        definition.manifest.contributes.tools.length !== 0 ||
        definition.manifest.contributes.skills.length > MAX_SKILLS ||
        definition.manifest.contributes.skills.some(
            (skill) => skill.path !== skill.id || skill.allowedTools.length !== 0,
        )
    )
        throw new Error(
            "A local platform Skill directory may contribute only declared instruction Skills.",
        );
    const raw = await readMetadata(root, "approval.json");
    if (typeof raw !== "object" || raw === null || Array.isArray(raw))
        throw new Error("Invalid platform Skill directory approval.");
    const approval = raw as Record<string, unknown>;
    if (
        Object.keys(approval).sort().join(",") !== "id,manifestDigest,version" ||
        approval["id"] !== DIRECTORY_ID ||
        approval["version"] !== definition.manifest.version ||
        approval["manifestDigest"] !== createPlatformExtensionManifestDigest(definition.manifest)
    )
        throw new Error("Platform Skill directory approval drift; review and approve it again.");
    return {
        definition,
        approval: {
            id: DIRECTORY_ID,
            version: definition.manifest.version,
            manifestDigest: String(approval["manifestDigest"]),
        },
    };
}

/** Explicit maintainer action: returns approval data; never runs during server startup. */
export async function preparePlatformSkillDirectoryApproval(directory: string): Promise<{
    manifest: PlatformExtensionManifest;
    approval: PlatformExtensionApproval;
}> {
    const root = await checkedDirectory(directory);
    const entries = (await readdir(root, { withFileTypes: true })).sort((left, right) =>
        left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
    );
    const skills: PlatformExtensionManifest["contributes"]["skills"][number][] = [];
    for (const entry of entries) {
        if (entry.isSymbolicLink())
            throw new Error("Platform Skill root cannot contain symbolic links.");
        if (!entry.isDirectory()) continue;
        if (!/^[a-z0-9][a-z0-9._-]{1,63}$/.test(entry.name))
            throw new Error("Invalid platform Skill directory name.");
        if (skills.length >= MAX_SKILLS) throw new Error("Too many local platform Skills.");
        const contentDigest = await inspectPlatformSkillDirectory(
            path.join(root, entry.name),
            entry.name,
        );
        skills.push({ id: entry.name, path: entry.name, contentDigest, allowedTools: [] });
    }
    const manifest: PlatformExtensionManifest = {
        id: DIRECTORY_ID,
        version: "1.0.0",
        apiVersion: "1",
        description: "Deployment-approved local platform instruction Skills.",
        contributes: { tools: [], skills },
    };
    parsePlatformExtensionDefinition({ rootDirectory: root, manifest, tools: [] });
    return {
        manifest,
        approval: {
            id: DIRECTORY_ID,
            version: manifest.version,
            manifestDigest: createPlatformExtensionManifestDigest(manifest),
        },
    };
}
