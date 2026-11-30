/** 准备后端打包输入，通过 Linux 容器生成可移交给镜像的发行归档。 */
import { spawnSync } from "node:child_process";
import {
    cpSync,
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    realpathSync,
    rmSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { containedPath, dependencyInputs, workspaceArtifactDirectories } from "./pack-cache.mjs";

export const serverArtifact = "server.tar.gz";

/** 在独立暂存目录验证归档，调用方负责发布与清理。 */
export function stageServer(root, output, packages, refresh) {
    const temporary = join(root, "deploy/.pack-tmp");
    mkdirSync(temporary, { recursive: true });
    if (realpathSync(temporary) !== join(realpathSync(root), "deploy/.pack-tmp"))
        throw new Error("Deployment staging must not redirect to another directory.");
    const directory = containedPath(temporary, mkdtempSync(join(temporary, "server-")));
    const input = join(directory, "input");
    const exchange = join(directory, "exchange");
    const artifact = join(exchange, serverArtifact);

    /** 传入生产清单、发行文件和包管理配置。 */
    function stage(path) {
        const source = join(root, path);
        const target = containedPath(input, join(input, path));
        mkdirSync(dirname(target), { recursive: true });
        cpSync(source, target, { recursive: true });
    }

    try {
        for (const path of [...dependencyInputs, "patches"]) {
            if (existsSync(join(root, path))) stage(path);
        }
        for (const { folder, manifest } of packages.values()) {
            stage(relative(root, join(folder, "package.json")));
            for (const artifactDirectory of workspaceArtifactDirectories(manifest)) {
                stage(relative(root, join(folder, artifactDirectory)));
            }
        }
        mkdirSync(exchange);
        const mounts = [
            "--mount",
            `type=bind,source=${input},target=/input,readonly`,
            "--mount",
            `type=bind,source=${exchange},target=/output`,
        ];
        const previous = join(output, serverArtifact);
        if (!refresh && existsSync(previous) && lstatSync(previous).isFile()) {
            mounts.push("--mount", `type=bind,source=${previous},target=/previous.tar.gz,readonly`);
        }
        const result = spawnSync(
            "docker",
            [
                "run",
                "--rm",
                ...mounts,
                "--env",
                "COREPACK_ENABLE_DOWNLOAD_PROMPT=0",
                "node:22-bookworm-slim",
                "node",
                "/input/deploy/packaging/pack-server.mjs",
            ],
            { stdio: "inherit" },
        );
        if (result.error) throw result.error;
        if (result.status !== 0 || !lstatSync(artifact, { throwIfNoEntry: false })?.isFile())
            throw new Error("Linux server packaging did not produce a validated archive.");
        return { directory, artifact };
    } catch (error) {
        rmSync(directory, { recursive: true, force: true });
        throw error;
    }
}
