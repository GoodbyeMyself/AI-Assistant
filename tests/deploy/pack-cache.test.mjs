/** 打包缓存与单服务更新回归；只使用临时产物，不运行 pnpm 或 Docker。 */
import assert from "node:assert/strict";
import test from "node:test";
import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
    dependencyFingerprint,
    refreshWorkspaceArtifacts,
    serverPackages,
    workspaceTargets,
} from "../../deploy/packaging/pack-cache.mjs";

/** 创建目录后写入测试数据。 */
function write(file, value) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
}

/** 仅删除本测试创建的绝对临时目录。 */
function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), "assistant-pack-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    write(join(root, "package.json"), {
        name: "fixture",
        type: "module",
        packageManager: "pnpm@10.32.1",
    });
    write(join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    write(join(root, "pnpm-workspace.yaml"), "packages: [apps/*, packages/*]\n");
    write(join(root, "apps/agent-server/package.json"), {
        name: "@assistant/agent-server",
        dependencies: { "@assistant/contracts": "workspace:*" },
    });
    write(join(root, "packages/contracts/package.json"), {
        name: "@assistant/contracts",
        exports: "./dist/index.js",
        files: ["dist", "skills"],
    });
    write(join(root, "apps/agent-server/dist/server-main.js"), "// latest server\n");
    write(join(root, "packages/contracts/dist/index.js"), "// latest contract\n");
    write(join(root, "packages/contracts/skills/intro/SKILL.md"), "current Skill");
    return root;
}

test("dependency fingerprint ignores dist edits but invalidates on lockfile, manifests and patches", (t) => {
    const root = fixture(t);
    const initial = dependencyFingerprint(root, serverPackages(root));
    write(join(root, "packages/contracts/dist/index.js"), "// new application code\n");
    assert.equal(dependencyFingerprint(root, serverPackages(root)), initial);
    write(join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n# changed\n");
    assert.notEqual(dependencyFingerprint(root, serverPackages(root)), initial);
    const locked = dependencyFingerprint(root, serverPackages(root));
    write(join(root, "patches/fix.patch"), "patch bytes");
    assert.notEqual(dependencyFingerprint(root, serverPackages(root)), locked);
    const patched = dependencyFingerprint(root, serverPackages(root));
    write(join(root, "packages/contracts/package.json"), {
        name: "@assistant/contracts",
        version: "2",
    });
    assert.notEqual(dependencyFingerprint(root, serverPackages(root)), patched);
});

test("cache refresh replaces dist and declared Skills in every workspace peer copy", (t) => {
    const root = fixture(t);
    const server = join(root, "deploy/out/server");
    write(join(server, "package.json"), { name: "@assistant/agent-server" });
    const targets = ["contract-v1", "contract-peer-v2"].map((name) =>
        join(server, "node_modules/.pnpm", name, "node_modules/@assistant/contracts"),
    );
    for (const target of targets) {
        write(join(target, "package.json"), { name: "@assistant/contracts" });
        write(join(target, "dist/obsolete.js"), "old");
        write(join(target, "skills/obsolete/SKILL.md"), "old Skill");
    }
    const vendor = join(server, "node_modules/.pnpm/vendor/node_modules/vendor/index.js");
    write(vendor, "vendor untouched");
    const packages = serverPackages(root);
    refreshWorkspaceArtifacts(server, packages, workspaceTargets(server, packages));
    for (const target of targets) {
        assert.equal(readFileSync(join(target, "dist/index.js"), "utf8"), "// latest contract\n");
        assert.equal(existsSync(join(target, "dist/obsolete.js")), false);
        assert.equal(readFileSync(join(target, "skills/intro/SKILL.md"), "utf8"), "current Skill");
        assert.equal(existsSync(join(target, "skills/obsolete/SKILL.md")), false);
    }
    assert.equal(readFileSync(vendor, "utf8"), "vendor untouched");
    rmSync(targets[0], { recursive: true });
    symlinkSync(
        join(root, "packages/contracts"),
        targets[0],
        process.platform === "win32" ? "junction" : "dir",
    );
    assert.throws(() => workspaceTargets(server, packages), /outside/);
});

/** 将发行入口复制到独立测试工作区。 */
function copyPackaging(root) {
    const source = fileURLToPath(new URL("../../deploy/packaging/", import.meta.url));
    cpSync(source, join(root, "deploy/packaging"), { recursive: true });
}

test("web-only packaging works without Docker and preserves the server archive", (t) => {
    const root = fixture(t);
    copyPackaging(root);
    write(join(root, "apps/assistant-web/dist/index.html"), "latest web");
    write(join(root, "deploy/out/web/obsolete.js"), "old web");
    const server = join(root, "deploy/out/server.tar.gz");
    write(server, "server untouched");
    const release = join(root, "deploy/out/release.json");
    write(release, { artifacts: { server: { packedAt: "previous-server" } } });
    const run = () =>
        spawnSync(process.execPath, [join(root, "deploy/packaging/pack.mjs"), "--service", "web"], {
            encoding: "utf8",
            env: { ...process.env, PATH: "" },
        });
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(server, "utf8"), "server untouched");
    assert.equal(existsSync(join(root, "deploy/out/web/obsolete.js")), false);
    assert.deepEqual(JSON.parse(readFileSync(release, "utf8")).updatedServices, ["web"]);
    assert.equal(
        JSON.parse(readFileSync(release, "utf8")).artifacts.server.packedAt,
        "previous-server",
    );
    const previous = readFileSync(release, "utf8");
    rmSync(join(root, "apps/assistant-web/dist/index.html"));
    assert.notEqual(run().status, 0);
    assert.equal(readFileSync(release, "utf8"), previous);
});

test("failed Linux packaging leaves the previous server archive and release manifest intact", (t) => {
    const root = fixture(t);
    copyPackaging(root);
    const archive = join(root, "deploy/out/server.tar.gz");
    const release = join(root, "deploy/out/release.json");
    write(archive, "previous archive");
    write(release, "{}");
    const result = spawnSync(
        process.execPath,
        [join(root, "deploy/packaging/pack.mjs"), "--service", "server"],
        {
            encoding: "utf8",
            env: { ...process.env, PATH: "" },
        },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /spawnSync docker ENOENT/);
    assert.equal(readFileSync(archive, "utf8"), "previous archive");
    assert.equal(readFileSync(release, "utf8"), "{}");
    assert.equal(existsSync(join(root, "deploy/.pack.lock")), false);
});
