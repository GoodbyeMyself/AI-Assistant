// 组装 High Quality Datasets 发行目录：只复制已审阅内容并生成工具摘要。
// 不执行 uv 或网络安装；镜像在构建阶段按锁文件同步依赖。
import { createHash } from "node:crypto";
import {
    cpSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const source = resolve(root, "mcp/high-quality-datasets");
const out = resolve(root, "deploy/out/high-quality-datasets");

/** 递归列出目录内全部文件，返回以 / 分隔的相对路径并禁止符号链接。 */
function listFiles(directory, base = directory) {
    const files = [];
    for (const entry of readdirSync(directory).sort()) {
        const path = join(directory, entry);
        const stat = statSync(path);
        if (stat.isSymbolicLink()) {
            throw new Error(`发行目录不允许符号链接: ${path}`);
        }
        if (stat.isDirectory()) {
            files.push(...listFiles(path, base));
        } else {
            files.push(relative(base, path).split("\\").join("/"));
        }
    }
    return files;
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

for (const entry of ["pyproject.toml", "uv.lock", "README.md"]) {
    cpSync(join(source, entry), join(out, entry));
}
cpSync(join(source, "src"), join(out, "src"), { recursive: true });
cpSync(join(source, "tools"), join(out, "tools"), { recursive: true });
cpSync(join(source, "skills"), join(out, "skills"), { recursive: true });

// 工具摘要用于部署前核对发行内容是否与审阅版本一致；
// 摘要变化不等于平台已批准，仍需重新审核。
const files = listFiles(join(out, "tools"));
const entries = files.map((file) => ({
    path: file,
    sha256: createHash("sha256")
        .update(readFileSync(join(out, "tools", file)))
        .digest("hex"),
}));
const catalog = JSON.stringify(entries);

writeFileSync(
    join(out, "tools-digest.json"),
    `${JSON.stringify(
        {
            toolFiles: entries.length,
            digest: createHash("sha256").update(catalog).digest("hex"),
            entries,
        },
        null,
        2,
    )}\n`,
    "utf8",
);

console.log(`High Quality Datasets 发行目录已生成：${entries.length} 个工具文件。`);
