/** 附件上传、解析与私有存储；本文件实现 parser.ts。 */

import { readFile } from "node:fs/promises";
import { Unzip, UnzipInflate } from "fflate";
import mammoth from "mammoth";
import type { AttachmentSection } from "@assistant/contracts";

export interface ParseDocumentInput {
    path: string;
    extension: string;
    maxCharacters: number;
    maxPages: number;
    maxExpandedBytes: number;
}

/** Called only in a bounded worker. Never convert document HTML or follow external links. */
export async function parseDocument(input: ParseDocumentInput): Promise<AttachmentSection[]> {
    const bytes = await readFile(input.path);
    const sections: AttachmentSection[] = [];
    let count = 0;

    /** 追加当前状态。 */
    const append = (location: string, text: string) => {
        count += text.length;
        if (count > input.maxCharacters) throw new Error("DOCUMENT_TOO_LONG");
        if (text.trim()) sections.push({ location, text });
    };
    if (input.extension === "pdf") {
        if (!bytes.subarray(0, 5).equals(Buffer.from("%PDF-")))
            throw new Error("INVALID_FILE_TYPE");
        const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
        const loading = getDocument({
            data: new Uint8Array(bytes),
            isEvalSupported: false,
            useSystemFonts: false,
            disableFontFace: true,
            useWorkerFetch: false,
            verbosity: 0,
        });
        try {
            const document = await loading.promise;
            if (document.numPages > input.maxPages) throw new Error("DOCUMENT_TOO_LONG");
            for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
                const page = await document.getPage(pageNumber);
                const content = await page.getTextContent();
                if (!content.items.some((item) => "str" in item && item.str.trim()))
                    throw new Error("OCR_NOT_CONFIGURED");
                append(
                    `第 ${pageNumber} 页`,
                    content.items
                        .map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : " ") : ""))
                        .join(""),
                );
                page.cleanup();
            }
        } finally {
            await loading.destroy();
        }
    } else if (input.extension === "docx") {
        if (bytes.readUInt32LE(0) !== 0x04034b50) throw new Error("INVALID_FILE_TYPE");
        let expanded = 0;
        let entries = 0;
        const archive: Record<string, Uint8Array> = Object.create(null) as Record<
            string,
            Uint8Array
        >;
        const names = new Set<string>();
        const unzip = new Unzip((entry) => {
            if (
                ++entries > 2000 ||
                names.has(entry.name) ||
                entry.name.includes("..") ||
                entry.name.startsWith("/") ||
                /vbaProject\.bin$/i.test(entry.name)
            )
                throw new Error("INVALID_ARCHIVE");
            names.add(entry.name);
            const chunks: Uint8Array[] = [];
            const isXml = entry.name.endsWith(".xml") || entry.name.endsWith(".rels");
            entry.ondata = (error, data, final) => {
                if (error) throw new Error("INVALID_ARCHIVE");
                expanded += data.length;
                if (expanded > input.maxExpandedBytes) throw new Error("INVALID_ARCHIVE");
                if (isXml) chunks.push(data);
                if (final && isXml) archive[entry.name] = Buffer.concat(chunks);
            };
            entry.start();
        });
        unzip.register(UnzipInflate);
        for (let offset = 0; offset < bytes.length; offset += 4096)
            unzip.push(bytes.subarray(offset, offset + 4096), offset + 4096 >= bytes.length);
        if (!archive["word/document.xml"] || !archive["[Content_Types].xml"])
            throw new Error("INVALID_FILE_TYPE");
        if (
            !Buffer.from(archive["[Content_Types].xml"])
                .toString("utf8")
                .includes(
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",
                )
        )
            throw new Error("INVALID_FILE_TYPE");
        for (const xml of Object.values(archive)) {
            if (/<!DOCTYPE|<!ENTITY/i.test(Buffer.from(xml).toString("utf8")))
                throw new Error("INVALID_ARCHIVE");
        }
        const result = await mammoth.extractRawText({ buffer: bytes });
        if (result.messages.some((message) => message.type === "error"))
            throw new Error("PARSE_FAILED");
        result.value.split(/\n\s*\n/).forEach((text, index) => append(`段落 ${index + 1}`, text));
    } else {
        if (bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw new Error("INVALID_FILE_TYPE");
        let text: string;
        try {
            text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        } catch {
            throw new Error("UNSUPPORTED_ENCODING");
        }
        for (let index = 0; index < text.length; index++) {
            const code = text.charCodeAt(index);
            if (code < 32 && code !== 9 && code !== 10 && code !== 13)
                throw new Error("INVALID_FILE_TYPE");
        }
        const lines = text.split(/\r?\n/);
        for (let index = 0; index < lines.length; index += 40)
            append(
                `行 ${index + 1}–${Math.min(index + 40, lines.length)}`,
                lines.slice(index, index + 40).join("\n"),
            );
    }
    if (!sections.length) throw new Error("NO_EXTRACTABLE_TEXT");
    return sections;
}
