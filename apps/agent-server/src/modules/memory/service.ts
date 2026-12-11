/** 本人记忆管理、按主题召回和历史搜索。 */
import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { VerifiedPrincipal } from "@assistant/context";
import {
    assertSensitiveInputSafe,
    memoryInputSchema,
    memorySettingsSchema,
    type MemoryInput,
} from "@assistant/contracts";
import { z } from "zod";
import { notFound, ServiceError } from "../../shared/errors.js";
import { cosine, type MemoryEmbedding } from "./embedding.js";
import { MEMORY_SCHEMA } from "./schema.js";

type Owner = Pick<VerifiedPrincipal, "tenantId" | "id">;
type MemoryRow = MemoryInput & {
    id: string;
    sourceSessionId: string | null;
    updatedAt: Date;
    vector: number[] | null;
};
type HistoryRow = {
    messageId: string;
    sessionId: string;
    content: string;
    createdAt: string;
    rank: number;
};
const columns =
    'm.id, m.category, m.topic, m.content, m.source_session_id AS "sourceSessionId", m.updated_at AS "updatedAt"';
const visible =
    "m.content IS NOT NULL AND (m.source_session_id IS NULL OR s.record->>'status' <> 'deleted')";
const cursorSchema = z.tuple([
    z.number().int().min(0).max(1),
    z.iso.datetime(),
    z.uuid(),
    z.string().length(64),
]);

function ownerValues(owner: Owner): [string, string] {
    return [owner.tenantId, owner.id];
}

function invalid(): ServiceError {
    return new ServiceError("INVALID_INPUT", "记忆或历史搜索参数有误。", 400);
}

function hash(value: string): string {
    return createHash("sha256").update(value).digest("hex");
}

export function normalized(value: string): string {
    return value
        .normalize("NFKC")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim();
}

export function memoryKey(topic: string): string {
    return hash(normalized(topic));
}

export function safeMemory(input: unknown): MemoryInput {
    const parsed = memoryInputSchema.safeParse(input);
    if (!parsed.success || !normalized(parsed.data.topic)) throw invalid();
    try {
        assertSensitiveInputSafe(parsed.data);
    } catch {
        throw invalid();
    }
    return parsed.data;
}

/** 英文项目别名要求完整词边界，中文项目名允许直接出现在连续文本内。 */
function namesProject(query: string, topic: string): boolean {
    const key = normalized(topic);
    if (!key) return false;
    return /^[a-z0-9 ]+$/u.test(key) ? ` ${query} `.includes(` ${key} `) : query.includes(key);
}

/** 识别显式历史请求，普通业务问法继续走聊天。 */
export function historyCommand(message: string): string | undefined {
    const text = message.trim();
    const command = /^\/history(?:\s+([\s\S]*))?$/i.exec(text);
    if (command) return command[1]?.trim() ?? "";
    const request =
        /^(?:请)?(?:帮我)?(?:找(?:一下)?|查(?:一下)?|搜索)(?:我)?(?:之前|以前|过去)(?:问过的|问的|提过的|的|关于)?\s*(.*)$/u.exec(
            text,
        );
    const query = request?.[1]?.replace(/^关于\s*|[？?。]$/gu, "").trim();
    return query?.replace(/(?<=.)(?:的)?(?:问题|提问)$/u, "").trim();
}

export class MemoryService {
    constructor(
        readonly pool: Pool,
        readonly embedding?: MemoryEmbedding,
    ) {}

    async initialize(): Promise<void> {
        await this.pool.query(MEMORY_SCHEMA);
        await this.pool.query(
            "UPDATE assistant.memory_tasks SET state='done' WHERE state='running'",
        );
    }

    async settings(owner: Owner) {
        const { rows } = await this.pool.query<{ learning: boolean; recall: boolean }>(
            "SELECT learning,recall FROM assistant.memory_settings WHERE tenant_id=$1 AND owner_id=$2",
            ownerValues(owner),
        );
        return rows[0] ?? { learning: true, recall: true };
    }

    async saveSettings(owner: Owner, input: unknown) {
        const parsed = memorySettingsSchema.safeParse(input);
        if (!parsed.success) throw invalid();
        const { learning, recall } = parsed.data;
        await this.pool.query(
            `INSERT INTO assistant.memory_settings AS s (tenant_id,owner_id,learning,recall,generation,learning_since)
             VALUES ($1,$2,$3,$4,CASE WHEN $3 THEN 0 ELSE 1 END,CASE WHEN $3 THEN '-infinity'::timestamptz ELSE now() END)
             ON CONFLICT (tenant_id,owner_id) DO UPDATE SET learning=$3,recall=$4,
                 generation=s.generation+CASE WHEN s.learning <> $3 THEN 1 ELSE 0 END,
                 learning_since=CASE WHEN s.learning <> $3 THEN now() ELSE s.learning_since END`,
            [...ownerValues(owner), learning, recall],
        );
        return parsed.data;
    }

    async list(owner: Owner) {
        const { rows } = await this.pool.query<MemoryRow>(
            `SELECT ${columns} FROM assistant.user_memories m LEFT JOIN assistant.sessions s ON s.id=m.source_session_id
             WHERE m.tenant_id=$1 AND m.owner_id=$2 AND ${visible} ORDER BY m.updated_at DESC,m.id DESC`,
            ownerValues(owner),
        );
        return rows;
    }

    async save(owner: Owner, input: unknown, id?: string) {
        const item = safeMemory(input);
        const values = [
            ...ownerValues(owner),
            item.category,
            memoryKey(item.topic),
            item.topic,
            item.content,
            id ?? randomUUID(),
        ];
        const write = id
            ? `UPDATE assistant.user_memories AS m SET category=$3,topic_key=$4,topic=$5,content=$6,
                   manual=true,source_session_id=NULL,source_run_id=NULL,vector=NULL,vector_version=NULL,
                   vector_attempted_at=NULL,updated_at=clock_timestamp()
               WHERE tenant_id=$1 AND owner_id=$2 AND id=$7 AND content IS NOT NULL RETURNING ${columns}`
            : `INSERT INTO assistant.user_memories AS m (tenant_id,owner_id,category,topic_key,topic,content,id,manual)
               VALUES ($1,$2,$3,$4,$5,$6,$7,true)
               ON CONFLICT (tenant_id,owner_id,category,topic_key) DO UPDATE SET topic=$5,content=$6,manual=true,
                   source_session_id=NULL,source_run_id=NULL,vector=NULL,vector_version=NULL,
                   vector_attempted_at=NULL,updated_at=clock_timestamp() RETURNING ${columns}`;
        try {
            const { rows } = await this.pool.query<MemoryRow>(write, values);
            if (!rows[0]) throw notFound();
            return rows[0];
        } catch (error) {
            if (typeof error === "object" && error && "code" in error && error.code === "23505")
                throw new ServiceError("MEMORY_CONFLICT", "该主题已存在。", 409);
            throw error;
        }
    }

    async remove(owner: Owner, id: string): Promise<void> {
        const result = await this.pool.query(
            `UPDATE assistant.user_memories SET content=NULL,topic=NULL,vector=NULL,vector_version=NULL,
                source_session_id=NULL,source_run_id=NULL,updated_at=clock_timestamp()
             WHERE tenant_id=$1 AND owner_id=$2 AND id=$3 AND content IS NOT NULL`,
            [...ownerValues(owner), id],
        );
        if (!result.rowCount) throw notFound();
    }

    async search(owner: Owner, params: URLSearchParams) {
        const query = (params.get("q") ?? "").normalize("NFKC").trim().toLowerCase();
        const terms = query.split(/\s+/u).filter(Boolean);
        const from = params.get("from");
        const to = params.get("to");
        const date = z.iso.date().nullable();
        if (
            !query ||
            query.length > 120 ||
            terms.length > 12 ||
            !date.safeParse(from).success ||
            !date.safeParse(to).success ||
            (from && to && from > to)
        )
            throw invalid();
        const fingerprint = hash(JSON.stringify([query, from, to]));
        let cursor: z.infer<typeof cursorSchema> | undefined;
        if (params.has("cursor")) {
            try {
                const raw = params.get("cursor") ?? "";
                if (raw.length > 350) throw invalid();
                cursor = cursorSchema.parse(JSON.parse(Buffer.from(raw, "base64url").toString()));
                if (cursor[3] !== fingerprint) throw invalid();
            } catch {
                throw invalid();
            }
        }
        const { rows } = await this.pool.query<HistoryRow>(
            `WITH matches AS (
                SELECT m.id AS "messageId", m.session_id AS "sessionId", m.record->>'content' AS content,
                       m.created_at, CASE WHEN strpos(lower(normalize(m.record->>'content', NFKC)),$3)>0
                         THEN 1 ELSE 0 END AS rank
                FROM assistant.sessions s JOIN assistant.messages m ON m.session_id=s.id
                WHERE s.tenant_id=$1 AND s.owner_id=$2 AND s.record->>'status'<>'deleted'
                  AND m.record->>'role'='user' AND m.record->>'content' !~* '^\\s*(/(history|compact)(\\s|$)|【引用旧提问】|(请)?(帮我)?(找(一下)?|查(一下)?|搜索)(我)?(之前|以前|过去))'
                  AND ($5::date IS NULL OR m.created_at >= ($5::date::timestamp AT TIME ZONE 'UTC'))
                  AND ($6::date IS NULL OR m.created_at < (($6::date+1)::timestamp AT TIME ZONE 'UTC'))
                  AND NOT EXISTS (SELECT FROM unnest($4::text[]) AS token
                      WHERE strpos(lower(normalize(m.record->>'content', NFKC)),token)=0)
             ) SELECT "messageId","sessionId",left(content,240) AS content,rank,
                      to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt"
               FROM matches WHERE $7::int IS NULL OR (rank,created_at,"messageId") < ($7,$8::timestamptz,$9::uuid)
               ORDER BY rank DESC,created_at DESC,"messageId" DESC LIMIT 21`,
            [
                ...ownerValues(owner),
                query,
                terms,
                from,
                to,
                cursor?.[0] ?? null,
                cursor?.[1] ?? null,
                cursor?.[2] ?? null,
            ],
        );
        const page = rows.slice(0, 20);
        const last = page.at(-1);
        return {
            items: page.map(({ messageId, sessionId, content, createdAt }) => ({
                messageId,
                sessionId,
                excerpt: content,
                createdAt,
            })),
            nextCursor:
                rows.length > 20 && last
                    ? Buffer.from(
                          JSON.stringify([last.rank, last.createdAt, last.messageId, fingerprint]),
                      ).toString("base64url")
                    : null,
        };
    }

    async source(owner: Owner, id: string) {
        const { rows } = await this.pool.query<
            Pick<HistoryRow, "messageId" | "sessionId" | "content" | "createdAt">
        >(
            `SELECT m.id AS "messageId",m.session_id AS "sessionId",m.record->>'content' AS content,
                    to_char(m.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt"
             FROM assistant.sessions s JOIN assistant.messages m ON m.session_id=s.id
             WHERE s.tenant_id=$1 AND s.owner_id=$2 AND s.record->>'status'<>'deleted'
               AND m.id=$3 AND m.record->>'role'='user'`,
            [...ownerValues(owner), id],
        );
        if (!rows[0]) throw notFound();
        return rows[0];
    }

    async recall(owner: Owner, message: string, signal?: AbortSignal): Promise<string> {
        if (!(await this.settings(owner)).recall) return "";
        const query = normalized(message.slice(0, 500));
        if (!query) return "";
        const { rows } = await this.pool.query<MemoryRow>(
            `SELECT ${columns},CASE WHEN m.vector_version=$3 THEN m.vector END AS vector
             FROM assistant.user_memories m LEFT JOIN assistant.sessions s ON s.id=m.source_session_id
             WHERE m.tenant_id=$1 AND m.owner_id=$2 AND ${visible} ORDER BY m.updated_at DESC,m.id DESC`,
            [...ownerValues(owner), this.embedding?.version ?? null],
        );
        const scoped = rows.filter(
            (row) =>
                row.category === "expression" ||
                row.category === "workflow" ||
                namesProject(query, row.topic),
        );
        const vector = scoped.some((row) => row.vector)
            ? await this.embedding?.embed(message.slice(0, 500), signal)
            : undefined;
        const ranked = scoped
            .map((row) => {
                const lexical = normalized(row.topic)
                    .split(" ")
                    .filter((term) => query.includes(term)).length;
                const semantic = vector && row.vector ? cosine(vector, row.vector) : 0;
                return { row, score: lexical + (semantic >= 0.45 ? semantic : 0) };
            })
            .filter(
                ({ row, score }) =>
                    score > 0 || row.category === "expression" || row.category === "workflow",
            )
            .sort((a, b) => b.score - a.score);
        const result: string[] = [];
        let remaining = 1000;
        for (const { row } of ranked.slice(0, 5)) {
            const line = JSON.stringify({ topic: row.topic, content: row.content });
            if (line.length > remaining) continue;
            result.push(line);
            remaining -= line.length + 1;
        }
        return result.join("\n");
    }
}
