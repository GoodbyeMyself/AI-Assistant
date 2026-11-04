/** 验证 skill-directory 的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    createPlatformExtensionManifestDigest,
    loadApprovedPlatformExtensions,
    preparePlatformSkillDirectoryApproval,
} from "../../packages/platform-extension-runtime/dist/index.js";
import { platformExtension as navigation } from "../../extensions/host-navigation/dist/index.js";

/** 提供fixture。 */
async function fixture(t) {
    // macOS tmpdir() may contain /var -> /private/var; normal fixtures need a link-free ancestor path.
    const root = await mkdtemp(join(await realpath(tmpdir()), "platform-skills-test-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    await mkdir(join(root, "guide"));
    await writeFile(
        join(root, "guide/SKILL.md"),
        "---\nname: guide\ndescription: Explain platform boundaries.\n---\nOnly use approved tools.\n",
    );
    return root;
}

/** 批准当前状态。 */
async function approve(root) {
    const { manifest, approval } = await preparePlatformSkillDirectoryApproval(root);
    await writeFile(join(root, "manifest.json"), JSON.stringify(manifest));
    await writeFile(join(root, "approval.json"), JSON.stringify(approval));
}

test("directory Skills join the approved runtime without registering Tools", async (t) => {
    const root = await fixture(t);
    await approve(root);
    const runtime = await loadApprovedPlatformExtensions([], undefined, root);
    try {
        assert.equal(runtime.tools.length, 0);
        assert.deepEqual(runtime.skills, ["/skills/local-platform-skills/guide"]);
        assert.equal(runtime.statuses[0].skillCount, 1);
        const snapshot = join(runtime.workspaceRoot, "skills/local-platform-skills/guide/SKILL.md");
        await writeFile(join(root, "guide/SKILL.md"), "modified after startup");
        assert.match(await readFile(snapshot, "utf8"), /Only use approved tools/);
        await assert.rejects(
            loadApprovedPlatformExtensions([], undefined, root),
            /frontmatter|content drift/,
        );
    } finally {
        await runtime.close();
    }
});

test("unapproved directories and metadata changes fail closed", async (t) => {
    const root = await fixture(t);
    await assert.rejects(loadApprovedPlatformExtensions([], undefined, root), { code: "ENOENT" });
    await approve(root);
    const manifest = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
    manifest.description = "changed without approval";
    await writeFile(join(root, "manifest.json"), JSON.stringify(manifest));
    await assert.rejects(loadApprovedPlatformExtensions([], undefined, root), /approval drift/);
});

test("valid Skill content changes require explicit reapproval", async (t) => {
    const root = await fixture(t);
    await approve(root);
    await writeFile(
        join(root, "guide/SKILL.md"),
        "---\nname: guide\ndescription: Explain platform boundaries.\n---\nChanged instructions.\n",
    );
    await assert.rejects(loadApprovedPlatformExtensions([], undefined, root), /content drift/);
    await approve(root);
    const runtime = await loadApprovedPlatformExtensions([], undefined, root);
    await runtime.close();
});

test("local Skills reject tool declarations, missing descriptions and oversized contents", async (t) => {
    const root = await fixture(t);
    await approve(root);
    const manifest = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
    manifest.contributes.tools = [
        { name: "local_tool", riskLevel: "read", requiredPermissions: [] },
    ];
    await writeFile(join(root, "manifest.json"), JSON.stringify(manifest));
    await assert.rejects(loadApprovedPlatformExtensions([], undefined, root));
    await writeFile(join(root, "guide/SKILL.md"), "---\nname: guide\n---\nMissing description");
    await assert.rejects(preparePlatformSkillDirectoryApproval(root), /frontmatter/);
    await writeFile(join(root, "guide/SKILL.md"), "x".repeat(2 * 1024 * 1024 + 1));
    await assert.rejects(preparePlatformSkillDirectoryApproval(root), /size limit/);
});

test("linked Skill directories and linked ancestors are rejected", async (t) => {
    const root = await fixture(t);
    const alias = root + "-alias";
    t.after(() => rm(alias, { force: true, recursive: true }));
    await symlink(root, alias, process.platform === "win32" ? "junction" : "dir");
    await assert.rejects(preparePlatformSkillDirectoryApproval(alias), /ordinary directories/);
    await assert.rejects(
        preparePlatformSkillDirectoryApproval(join(alias, "guide")),
        /ordinary directories/,
    );
    await symlink(
        join(root, "guide"),
        join(root, "linked"),
        process.platform === "win32" ? "junction" : "dir",
    );
    await assert.rejects(preparePlatformSkillDirectoryApproval(root), /symbolic links/);
});

test("duplicate directory IDs conflict with configured extension approvals", async (t) => {
    const root = await fixture(t);
    await approve(root);
    const manifest = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
    const approval = JSON.parse(await readFile(join(root, "approval.json"), "utf8"));
    await assert.rejects(
        loadApprovedPlatformExtensions(
            [{ moduleSpecifier: "fixture-extension", approval }],
            async () => ({ platformExtension: { rootDirectory: root, manifest, tools: [] } }),
            root,
        ),
        /Duplicate Platform Extension approval/,
    );
});

test("directory Skills coexist with approved package Tools", async (t) => {
    const root = await fixture(t);
    await approve(root);
    const runtime = await loadApprovedPlatformExtensions(
        [
            {
                moduleSpecifier: "fixture-navigation",
                approval: {
                    id: navigation.manifest.id,
                    version: navigation.manifest.version,
                    manifestDigest: createPlatformExtensionManifestDigest(navigation.manifest),
                },
            },
        ],
        async () => ({ platformExtension: navigation }),
        root,
    );
    try {
        assert.equal(runtime.tools.length, 1);
        assert.equal(runtime.skills.length, 1);
        assert.deepEqual(
            runtime.statuses.map((status) => status.id),
            ["host-navigation", "local-platform-skills"],
        );
    } finally {
        await runtime.close();
    }
});

test("duplicate Skill names across directory and package sources fail closed", async (t) => {
    const root = await fixture(t);
    await approve(root);
    const manifest = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
    const other = { ...manifest, id: "package-guides" };
    await assert.rejects(
        loadApprovedPlatformExtensions(
            [
                {
                    moduleSpecifier: "fixture-guides",
                    approval: {
                        id: other.id,
                        version: other.version,
                        manifestDigest: createPlatformExtensionManifestDigest(other),
                    },
                },
            ],
            async () => ({
                platformExtension: { rootDirectory: root, manifest: other, tools: [] },
            }),
            root,
        ),
        /Duplicate Platform Skill name/,
    );
});
