/** 附件模块，负责 src/chat 下的实现。 */

import {
    attachmentPolicySchema,
    attachmentDtoSchema,
    type AttachmentPolicy,
    type AttachmentDto,
    type AttachmentSection,
} from "@assistant/contracts";

import type { HttpClient } from "../client/http-client.js";

/** 创建附件客户端。 */
export function createAttachmentsClient(http: HttpClient) {
    return {
        /** 提供附件策略。 */
        async attachmentPolicy(): Promise<AttachmentPolicy> {
            return attachmentPolicySchema.parse(await http.request("/attachments/policy"));
        },

        /** 提供upload附件。 */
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

        /** 移除附件。 */
        removeAttachment(sessionId: string, id: string): Promise<void> {
            return http.request(
                `/sessions/${encodeURIComponent(sessionId)}/attachments/${encodeURIComponent(id)}`,
                { method: "DELETE" },
            );
        },

        /** 提供附件文本。 */
        attachmentText(sessionId: string, id: string): Promise<{ sections: AttachmentSection[] }> {
            return http.request(
                `/sessions/${encodeURIComponent(sessionId)}/attachments/${encodeURIComponent(id)}/text`,
            );
        },

        /** 提供download附件。 */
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
