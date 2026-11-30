/** 验证artifacts的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    DOCUMENT_PARSER_FILES,
    stageDocumentParser,
} from "../../deploy/packaging/document-parser-artifacts.mjs";

test("OCR release staging includes exactly the approved build inputs", async (t) => {
    const root = await mkdtemp(join(tmpdir(), "assistant-ocr-release-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const source = join(root, "services/document-parser");
    await mkdir(source, { recursive: true });
    for (const name of DOCUMENT_PARSER_FILES) await writeFile(join(source, name), name);
    await writeFile(join(source, ".env"), "test-only-secret-do-not-copy");
    const out = join(root, "out");
    stageDocumentParser(root, out);
    assert.deepEqual(
        (await readdir(join(out, "document-parser"))).sort(),
        [...DOCUMENT_PARSER_FILES].sort(),
    );
    assert.equal(await readFile(join(out, "document-parser/engine.py"), "utf8"), "engine.py");
});
