// 只消费已构建桌面产物，隔离暂存后生成安装包，禁止隐式发布。
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "apps/assistant-desktop");
const require = createRequire(join(source, "package.json"));
const { build, Platform, Arch } = require("electron-builder");
const args = process.argv.slice(2);
const target = args[0];
if (
    !["mac-arm64", "mac-x64", "win-x64"].includes(target) ||
    args.slice(1).some((arg) => arg !== "--dir")
) {
    throw new Error("Usage: pnpm pack:desktop <mac-arm64|mac-x64|win-x64> [--dir]");
}
if (target.startsWith("mac") && process.platform !== "darwin")
    throw new Error("macOS packaging requires a macOS build host.");
const parent = join(root, "deploy/.pack-tmp");
await mkdir(parent, { recursive: true });
const stage = await mkdtemp(join(parent, "desktop-"));
try {
    await cp(join(source, "dist"), join(stage, "dist"), { recursive: true });
    await cp(join(source, "assets"), join(stage, "assets"), { recursive: true });
    const manifest = JSON.parse(await readFile(join(source, "package.json"), "utf8"));
    await writeFile(
        join(stage, "package.json"),
        JSON.stringify(
            {
                name: manifest.name,
                version: manifest.version,
                type: "module",
                main: manifest.main,
                description: "企业智能助手桌面客户端",
                author: "Enterprise Assistant",
                private: true,
            },
            null,
            4,
        ),
    );
    const platform = target.startsWith("mac") ? Platform.MAC : Platform.WINDOWS;
    const arch = target.endsWith("arm64") ? Arch.arm64 : Arch.x64;
    await build({
        projectDir: stage,
        publish: "never",
        targets: platform.createTarget(
            args.includes("--dir") ? "dir" : platform === Platform.MAC ? "dmg" : "nsis",
            arch,
        ),
        config: {
            appId: "com.enterprise.assistant.desktop",
            productName: "企业智能助手",
            electronVersion: manifest.devDependencies.electron,
            directories: { output: join(root, "deploy/out/desktop", target) },
            files: ["dist/**/*", "assets/**/*", "package.json"],
            icon: join(source, "assets/icon.png"),
            asar: true,
            npmRebuild: false,
            artifactName: "assistant-desktop-${version}-${os}-${arch}.${ext}",
            mac: {
                category: "public.app-category.productivity",
                minimumSystemVersion: "13.0.0",
                identity: null,
                notarize: false,
            },
            win: { signExecutable: false },
            nsis: { oneClick: false, allowToChangeInstallationDirectory: true },
        },
    });
    console.log("未签名测试产物已生成；签名、公证与目标系统实机验收需单独确认。未执行发布。");
} finally {
    await rm(stage, { recursive: true, force: true });
}
