/** 会话附件上传、策略与二进制下载。 */

import type { CsvDraftRequest, CsvDraftView } from "./port.js";
import {
    attachmentPolicySchema,
    attachmentDtoSchema,
    type AttachmentPolicy,
    type AttachmentDto,
    type AttachmentSection,
} from "@assistant/contracts";

import type { HttpClient } from "../client/http-client.js";

/** 创建绑定 HttpClient 的附件 API 门面。 */
export function createAttachmentsClient(http: HttpClient) {
    return {
        async attachmentPolicy(): Promise<AttachmentPolicy> {
            return attachmentPolicySchema.parse(await http.request("/attachments/policy"));
        },

        /**
         * 以 octet-stream 上传文件；禁用 401 重试，避免大文件重复上传。
         */
        async uploadAttachment(
            sessionId: string,
            file: File,
            signal?: AbortSignal,
        ): Promise<AttachmentDto> {
            return attachmentDtoSchema.parse(
                await http.request(
                    `/sessions/${encodeURIComponent(sessionId)}/attachments`,
                    {
                        method: "POST",
                        body: file,
                        headers: {
                            "content-type": "application/octet-stream",
                            "x-file-name": encodeURIComponent(file.name),
                        },
                        ...(signal ? { signal } : {}),
                    },
                    false,
                ),
            );
        },

        removeAttachment(sessionId: string, id: string): Promise<void> {
            return http.request(
                `/sessions/${encodeURIComponent(sessionId)}/attachments/${encodeURIComponent(id)}`,
                { method: "DELETE" },
            );
        },

        attachmentText(sessionId: string, id: string): Promise<{ sections: AttachmentSection[] }> {
            return http.request(
                `/sessions/${encodeURIComponent(sessionId)}/attachments/${encodeURIComponent(id)}/text`,
            );
        },

        csvDraft(sessionId: string, id: string, input: CsvDraftRequest) {
            return http.request<CsvDraftView>(
                `/sessions/${encodeURIComponent(sessionId)}/attachments/${encodeURIComponent(id)}/csv-draft`,
                { method: "edits" in input ? "PATCH" : "POST", body: JSON.stringify(input) },
            );
        },

        /** 二进制内容不走 JSON request，直接 fetch 后取 Blob。 */
        async downloadAttachment(sessionId: string, id: string): Promise<Blob> {
            const token = await http.credential();

            const response = await http.fetch(
                `${http.baseUrl}/sessions/${encodeURIComponent(sessionId)}/attachments/${encodeURIComponent(id)}/content`,
                { headers: { authorization: `Bearer ${token}` } },
            );

            if (!response.ok) await http.throwResponse(response);

            return response.blob();
        },
    };
}
