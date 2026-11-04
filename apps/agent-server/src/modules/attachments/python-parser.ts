/** 附件上传、解析与私有存储；本文件实现 python-parser.ts。 */

import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { AttachmentSection } from "@assistant/contracts";
import type { AttachmentConfiguration } from "./config.js";

const sectionSchema = z
    .object({
        location: z.string().min(1).max(100),
        text: z.string().min(1),
        pageNumber: z.number().int().positive(),
        method: z.enum(["text", "ocr"]),
        confidence: z.number().min(0).max(1).optional(),
    })
    .strict();

/** Fixed deployment endpoint; no URL, identity or filesystem path comes from the user. */
export async function parseWithPython(
    path: string,
    extension: string,
    config: AttachmentConfiguration,
    signal: AbortSignal,
): Promise<AttachmentSection[]> {
    if (!config.ocr) throw new Error("OCR_NOT_CONFIGURED");
    if (!["http://document-parser:8090", "http://127.0.0.1:8090"].includes(config.ocr.endpoint))
        throw new Error("OCR_NOT_CONFIGURED");
    if (!["pdf", "png", "jpg", "jpeg"].includes(extension)) throw new Error("INVALID_FILE_TYPE");
    const token = process.env["DOCUMENT_PARSER_TOKEN"];
    if (!token || token.length < 32 || !/^[\x21-\x7e]+$/.test(token))
        throw new Error("OCR_NOT_CONFIGURED");
    const endpoint = new URL("/parse", config.ocr.endpoint);
    endpoint.search = new URLSearchParams({
        extension,
        maxPages: String(config.maxPages),
        maxCharacters: String(config.maxExtractedCharacters),
    }).toString();
    const bytes = await readFile(path);
    const response = await fetch(endpoint, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream" },
        body: new Uint8Array(bytes),
        redirect: "error",
        signal,
    }).catch((error: unknown) => {
        if (signal.aborted) throw error;
        throw new Error("OCR_UNAVAILABLE");
    });
    if ([401, 403, 429].includes(response.status) || response.status >= 500) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error("OCR_UNAVAILABLE");
    }
    if (
        response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !==
        "application/json"
    ) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error("PARSE_FAILED");
    }
    if (!response.body) throw new Error("PARSE_FAILED");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
        while (true) {
            const chunk = await reader.read();
            if (chunk.done) break;
            const bytes: unknown = chunk.value;
            if (!(bytes instanceof Uint8Array)) throw new Error("PARSE_FAILED");
            size += bytes.byteLength;
            if (size > 4 * 1024 * 1024) throw new Error("DOCUMENT_TOO_LONG");
            chunks.push(bytes);
        }
    } finally {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
    }
    const result: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!response.ok) {
        const error = z.object({ error: z.string() }).safeParse(result);
        const allowed = [
            "IMAGE_TOO_LARGE",
            "DOCUMENT_TOO_LONG",
            "INVALID_FILE_TYPE",
            "OCR_NO_TEXT",
            "OCR_LOW_CONFIDENCE",
            "PROCESSING_TIMEOUT",
        ];
        throw new Error(
            error.success && allowed.includes(error.data.error) ? error.data.error : "PARSE_FAILED",
        );
    }
    const parsed = z
        .object({ sections: z.array(sectionSchema).min(1).max(config.maxPages) })
        .strict()
        .parse(result);
    if (
        parsed.sections.some(
            (section, index) => section.pageNumber !== index + 1 || !section.text.trim(),
        )
    )
        throw new Error("PARSE_FAILED");
    if (
        parsed.sections.some(
            (section) =>
                section.method === "ocr" &&
                (section.confidence === undefined || section.confidence < 0.5),
        )
    )
        throw new Error("OCR_LOW_CONFIDENCE");
    if (
        parsed.sections.reduce((total, section) => total + section.text.length, 0) >
        config.maxExtractedCharacters
    )
        throw new Error("DOCUMENT_TOO_LONG");
    return parsed.sections.map(({ confidence, ...section }) => ({
        ...section,
        ...(confidence === undefined ? {} : { confidence }),
    }));
}
