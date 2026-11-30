/** documentparserartifacts模块，负责 deploy 下的实现。 */

import { copyFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

// Explicit release inputs: never copy environments, caches, test data or private files.
export const DOCUMENT_PARSER_FILES = Object.freeze([
    "Dockerfile",
    ".dockerignore",
    "requirements.txt",
    "engine.py",
    "server.py",
]);

/** 提供stageDocumentParser。 */
export function stageDocumentParser(repoRoot, bundleDir) {
    const source = resolve(repoRoot, "services/document-parser");
    const target = resolve(bundleDir, "document-parser");
    mkdirSync(target, { recursive: true });
    for (const name of DOCUMENT_PARSER_FILES) {
        copyFileSync(resolve(source, name), resolve(target, name));
    }
}
