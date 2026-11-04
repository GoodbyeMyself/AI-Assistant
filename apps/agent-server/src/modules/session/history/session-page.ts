/** 会话运行、历史恢复与持久化；本文件实现 session-page.ts。 */

import { sessionPageQuerySchema, type SessionPageOptions } from "@assistant/contracts";
import { z } from "zod";
import { ServiceError } from "../../../shared/errors.js";
import type { SessionRecord } from "../persistence/store.js";

const cursorSchema = z
    .object({ createdAt: z.iso.datetime({ offset: true }), id: z.string().uuid() })
    .strict();

/** 读取会话分页。 */
export function readSessionPage(options: SessionPageOptions) {
    try {
        const query = sessionPageQuerySchema.parse(options);
        const cursor =
            query.before === undefined
                ? undefined
                : cursorSchema.parse(
                      JSON.parse(Buffer.from(query.before, "base64url").toString("utf8")),
                  );
        return { limit: query.limit, cursor };
    } catch {
        throw new ServiceError(
            "INVALID_SESSION_PAGE",
            "Invalid session pagination parameters.",
            400,
        );
    }
}

/** 提供会话分页。 */
export function sessionPage(
    rows: readonly { record: SessionRecord; cursorTime: string }[],
    limit: number,
) {
    const hasMore = rows.length > limit;
    const selected = rows.slice(0, limit);
    const last = selected.at(-1);
    return {
        items: selected.map((row) => structuredClone(row.record)),
        hasMore,
        ...(hasMore && last
            ? {
                  nextCursor: Buffer.from(
                      JSON.stringify({ createdAt: last.cursorTime, id: last.record.id }),
                  ).toString("base64url"),
              }
            : {}),
    };
}
