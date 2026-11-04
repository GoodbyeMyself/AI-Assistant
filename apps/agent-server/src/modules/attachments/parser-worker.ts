/** 附件上传、解析与私有存储；本文件实现 parser-worker.ts。 */

import { parentPort, workerData } from "node:worker_threads";
import { parseDocument, type ParseDocumentInput } from "./parser.js";

try {
    const sections = await parseDocument(workerData as ParseDocumentInput);
    parentPort?.postMessage({ sections });
} catch (error) {
    const known = [
        "DOCUMENT_TOO_LONG",
        "OCR_NOT_CONFIGURED",
        "INVALID_FILE_TYPE",
        "INVALID_ARCHIVE",
        "NO_EXTRACTABLE_TEXT",
        "UNSUPPORTED_ENCODING",
    ];
    parentPort?.postMessage({
        error:
            error instanceof Error && known.includes(error.message)
                ? error.message
                : "PARSE_FAILED",
    });
} finally {
    parentPort?.close();
}
