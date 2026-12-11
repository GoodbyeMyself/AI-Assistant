// Standalone Docker verification. Does not invoke pnpm or touch platform deployment containers.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const image = "assistant-document-parser:test";

/** 运行当前状态。 */
function run(command, args) {
    const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
}
run(process.execPath, ["--test", "tests/document-parser/artifacts.test.mjs"]);
// Inspect only synthetic configuration; never log the expanded Compose environment.
for (const integration of [false, true]) {
    const result = spawnSync(
        "docker",
        [
            "compose",
            "--project-directory",
            "deploy",
            "-f",
            "deploy/compose/docker-compose.postgres.yml",
            "-f",
            "deploy/compose/docker-compose.yml",
            ...(integration ? ["-f", "deploy/compose/docker-compose.integration.yml"] : []),
            "-f",
            "deploy/compose/docker-compose.ocr.yml",
            "config",
            "--format",
            "json",
        ],
        {
            cwd: root,
            encoding: "utf8",
            env: {
                ...process.env,
                MODEL_ENCRYPTION_KEY: "test-only-configuration-key-not-for-runtime",
                DOCUMENT_PARSER_TOKEN: "test-only-ocr-token-12345678901234567890",
                POSTGRES_PASSWORD: "test-only-compose-password",
                PLATFORM_EXTENSIONS: "[]",
                EMBED_PORT: "8081",
            },
        },
    );
    if (result.status !== 0) throw new Error(result.stderr || "Compose configuration failed");
    const config = JSON.parse(result.stdout);
    assert.equal(config.networks["document-processing"].internal, true);
    assert.deepEqual(Object.keys(config.services["document-parser"].networks), [
        "document-processing",
    ]);
    assert.ok(Object.hasOwn(config.services["agent-server"].networks, "default"));
    assert.ok(Object.hasOwn(config.services["agent-server"].networks, "document-processing"));
    assert.equal(Object.hasOwn(config.services["agent-server"].networks, "integration"), integration);
    assert.equal(config.services["agent-server"].depends_on.postgres.condition, "service_healthy");
    assert.deepEqual(
        config.services["assistant-embed"].ports.map((port) => port.published),
        [integration ? "5511" : "8081"],
    );
    const attachmentConfig = config.services["agent-server"].volumes.find(
        (volume) => volume.target === "/opt/assistant/attachments.json",
    );
    assert.equal(
        resolve(attachmentConfig.source),
        resolve(root, "deploy/config/attachments.ocr.json"),
    );
    assert.equal(config.services["document-parser"].ports, undefined);
}
console.log(
    "Standard and integration Compose OCR overlays preserve platform networks and isolate the parser.",
);
run("docker", ["build", "-t", image, "services/document-parser"]);
const common = [
    "run",
    "--rm",
    "--network",
    "none",
    "--read-only",
    "--tmpfs",
    "/tmp:size=256m,mode=1777",
    "--memory",
    "1g",
    "--cpus",
    "2",
    "--pids-limit",
    "64",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "-v",
    `${resolve(root, "tests/document-parser")}:/tests:ro`,
    "-e",
    "PARSER_SOURCE=/app",
];
run("docker", [
    ...common,
    image,
    "python",
    "-m",
    "unittest",
    "discover",
    "-s",
    "/tests",
    "-p",
    "test_*.py",
]);
const font = process.env.OCR_TEST_CHINESE_FONT;
if (font) {
    if (!existsSync(font))
        throw new Error("OCR_TEST_CHINESE_FONT must point to an existing local font file");
    common.push(
        "-v",
        `${resolve(font)}:/fixtures/chinese-font:ro`,
        "-e",
        "OCR_TEST_CHINESE_FONT=/fixtures/chinese-font",
    );
} else {
    console.log(
        "Chinese image smoke test will be skipped. Set OCR_TEST_CHINESE_FONT to a Docker-shared Chinese font for full coverage.",
    );
}
run("docker", [...common, image, "python", "/tests/smoke.py"]);
