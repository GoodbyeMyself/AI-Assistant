/** 本人记忆、设置与历史搜索的传输契约。 */
import { z } from "zod";

export const memoryCategorySchema = z.enum(["expression", "workflow", "project", "goal"]);
export const memoryInputSchema = z.strictObject({
    category: memoryCategorySchema,
    topic: z.string().trim().min(1).max(80),
    content: z.string().trim().min(1).max(400),
});
export const memoryEntrySchema = memoryInputSchema.extend({
    id: z.string().uuid(),
    sourceSessionId: z.string().uuid().nullable(),
    updatedAt: z.string(),
});
export const memorySettingsSchema = z.strictObject({
    learning: z.boolean(),
    recall: z.boolean(),
});
export const memoryHistoryItemSchema = z.object({
    messageId: z.string().uuid(),
    sessionId: z.string().uuid(),
    excerpt: z.string(),
    createdAt: z.string(),
});
export const memoryHistoryPageSchema = z.object({
    items: z.array(memoryHistoryItemSchema),
    nextCursor: z.string().nullable(),
});
export type MemoryInput = z.infer<typeof memoryInputSchema>;
export type MemoryEntry = z.infer<typeof memoryEntrySchema>;
export type MemorySettings = z.infer<typeof memorySettingsSchema>;
export type MemoryHistoryPage = z.infer<typeof memoryHistoryPageSchema>;

export interface MemoryClient {
    list(): Promise<MemoryEntry[]>;
    save(input: MemoryInput, id?: string): Promise<MemoryEntry>;
    remove(id: string): Promise<void>;
    settings(input?: MemorySettings): Promise<MemorySettings>;
    search(query: string, cursor?: string, from?: string, to?: string): Promise<MemoryHistoryPage>;
    source(
        messageId: string,
    ): Promise<{ messageId: string; sessionId: string; content: string; createdAt: string }>;
}
