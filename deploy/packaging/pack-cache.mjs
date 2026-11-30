/** 部署依赖缓存与 workspace 产物刷新；不执行 pnpm 或构建。 */
import { createHash } from "node:crypto";
import {
    cpSync,
    existsSync,
    readFileSync,
    readdirSync,
    realpathSync,
    rmSync,
    statSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

export const dependencyInputs = [
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    ".npmrc",
    ".pnpmfile.cjs",
    ".pnpmfile.mjs",
    "deploy/packaging/pack-cache.mjs",
    "deploy/packaging/pack-server.mjs",
];

/** 验证真实路径留在指定目录内，禁止操作外部依赖或仓库源码。 */
export function containedPath(root, target) {
    const absolute = resolve(target);
    const inside = relative(resolve(root), absolute);
    if (!inside || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside))
        throw new Error(`Path is outside the generated directory: ${absolute}`);
    return absolute;
}

/** 读取当前四类 workspace，按生产依赖递归计算后端闭包。 */
export function serverPackages(root) {
    const packages = new Map();
    for (const group of ["apps", "packages", "core", "extensions"]) {
        const directory = join(root, group);
        if (!existsSync(directory)) continue;
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            const folder = join(directory, entry.name);
            const file = join(folder, "package.json");
            if (!existsSync(file)) continue;
            const manifest = JSON.parse(readFileSync(file, "utf8"));
            if (packages.has(manifest.name)) throw new Error("Duplicate workspace package name.");
            packages.set(manifest.name, { folder, manifest });
        }
    }
    const selected = new Map();
    /** 生产依赖和可选依赖都必须刷新；不包含纯开发依赖。 */
    function visit(name) {
        if (selected.has(name)) return;
        const entry = packages.get(name);
        if (!entry) throw new Error(`Missing workspace package: ${name}`);
        selected.set(name, entry);
        for (const dependency of Object.keys({
            ...entry.manifest.dependencies,
            ...entry.manifest.optionalDependencies,
            ...entry.manifest.peerDependencies,
        })) {
            if (packages.has(dependency)) visit(dependency);
        }
    }
    visit("@assistant/agent-server");
    return selected;
}

/** 输入包括锁文件、依赖清单、包管理配置、补丁与本机 ABI；不包括秘密环境文件。 */
export function dependencyFingerprint(root, packages) {
    const hash = createHash("sha256");
    hash.update(
        JSON.stringify([
            3,
            process.platform,
            process.arch,
            process.version,
            process.env.npm_config_user_agent ?? "",
        ]),
    );
    const paths = [...dependencyInputs];
    for (const { folder } of packages.values())
        paths.push(relative(root, join(folder, "package.json")));
    /** 补丁字节变化也使缓存失效。 */
    function patches(directory) {
        if (!existsSync(directory)) return;
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
            const file = join(directory, entry.name);
            if (entry.isSymbolicLink()) throw new Error("Patch symlinks are unsupported.");
            if (entry.isDirectory()) patches(file);
            else paths.push(relative(root, file));
        }
    }
    patches(join(root, "patches"));
    for (const path of paths.sort()) {
        hash.update(path.replaceAll("\\", "/") + "\0");
        hash.update(existsSync(join(root, path)) ? readFileSync(join(root, path)) : "<missing>");
    }
    return hash.digest("hex");
}

/** 返回构建产物及包清单明确声明的 Skills 发行目录。 */
export function workspaceArtifactDirectories(manifest) {
    return manifest.files?.includes("skills") ? ["dist", "skills"] : ["dist"];
}

/** 缓存支持 dist 运行时入口和显式声明的 Skills 目录。 */
export function supportsDistRefresh(packages) {
    /** 检查条件导出中的运行时路径。 */
    function supported(value) {
        if (typeof value === "string")
            return (
                value.startsWith("./dist/") ||
                value.startsWith("dist/") ||
                value === "./package.json"
            );
        if (value && typeof value === "object") return Object.values(value).every(supported);
        return true;
    }
    return [...packages.values()].every(
        ({ manifest }) =>
            [manifest.exports, manifest.main, manifest.module, manifest.bin].every(supported) &&
            (!manifest.files ||
                manifest.files.every(
                    (item) => item === "skills" || item === "dist" || item.startsWith("dist/"),
                )),
    );
}

/** 找齐所有 pnpm 虚拟存储中的 workspace 副本，禁止刷新源码链接或漏掉 peer 副本。 */
export function workspaceTargets(server, packages) {
    const realServer = realpathSync(server);
    if (relative(resolve(server), realServer) !== "")
        throw new Error("Deployment root is a symlink outside its expected location.");
    const store = join(server, "node_modules/.pnpm");
    const locations = new Map([...packages.keys()].map((name) => [name, new Set()]));
    locations.get("@assistant/agent-server").add(realServer);
    for (const entry of readdirSync(store, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        for (const name of packages.keys()) {
            const candidate = join(store, entry.name, "node_modules", name);
            if (!existsSync(join(candidate, "package.json"))) continue;
            const target = realpathSync(candidate);
            if (target !== realServer) containedPath(realServer, target);
            if (JSON.parse(readFileSync(join(target, "package.json"), "utf8")).name !== name)
                throw new Error("Invalid workspace deployment target.");
            locations.get(name).add(target);
        }
    }
    for (const [name, targets] of locations)
        if (!targets.size) throw new Error(`Missing packaged workspace: ${name}`);
    return locations;
}

/** 刷新每个 workspace 副本的发行目录，避免残留已删除的文件。 */
export function refreshWorkspaceArtifacts(server, packages, targets) {
    for (const [name, { folder, manifest }] of packages) {
        for (const directory of workspaceArtifactDirectories(manifest)) {
            const source = join(folder, directory);
            if (!existsSync(source) || !statSync(source).isDirectory())
                throw new Error(`Missing workspace artifact: ${name}/${directory}`);
            for (const target of targets.get(name)) {
                const output = containedPath(realpathSync(server), join(target, directory));
                rmSync(output, { recursive: true, force: true });
                cpSync(source, output, { recursive: true });
            }
        }
    }
}
