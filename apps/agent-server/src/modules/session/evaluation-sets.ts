/** 当前租户的评测集草稿和不可变发布版本。 */
import { randomUUID } from "node:crypto";
import type { VerifiedPrincipal } from "@assistant/context";
import { assertSensitiveInputSafe, SensitiveDataError } from "@assistant/contracts";
import type {
    EvaluationMaterial,
    EvaluationSet,
    EvaluationSetMember,
    EvaluationSetVersion,
} from "@assistant/contracts";
import type { Pool } from "pg";
import { z } from "zod";
import { forbidden, notFound, ServiceError } from "../../shared/errors.js";

const uuid = z.string().uuid();
const revision = z.number().int().nonnegative().max(2147483646);
const members = z
    .array(z.object({ caseId: uuid, version: revision.min(1) }).strict())
    .max(20)
    .refine(
        (items) => new Set(items.map(({ caseId }) => caseId.toLowerCase())).size === items.length,
    );
const command = z.discriminatedUnion("action", [
    z
        .object({
            action: z.literal("create"),
            name: z.string().trim().min(1).max(100),
            members: members.default([]),
        })
        .strict(),
    z.object({ action: z.literal("save"), id: uuid, revision, members }).strict(),
    z.object({ action: z.literal("publish"), id: uuid, revision }).strict(),
]);
const cutoff = "now() - interval '4320 hours'";
const columns =
    'id, name, revision, members, published_version AS "publishedVersion", created_at AS "createdAt"';
const visible = `tenant_id=$1 AND created_at > ${cutoff}`;
const invalid = (message = "用例集输入无效。") => new ServiceError("INVALID_INPUT", message, 400);
const conflict = () => new ServiceError("CONFLICT", "用例集已变化，请刷新后核对。", 409);

export class EvaluationSets {
    constructor(private readonly pool: Pool) {}

    async read(query: URLSearchParams, principal: VerifiedPrincipal) {
        this.authorize(principal);
        const id = query.get("id");
        const cursor = query.get("cursor");
        const rawVersion = query.get("version");
        const version = rawVersion === null ? null : Number(rawVersion);
        if (
            (id !== null && !uuid.safeParse(id).success) ||
            (cursor !== null && !uuid.safeParse(cursor).success) ||
            (version !== null &&
                (!id ||
                    !/^[1-9]\d{0,9}$/.test(rawVersion ?? "") ||
                    !revision.safeParse(version).success))
        )
            throw invalid();
        if (!id) {
            const { rows } = await this.pool.query<EvaluationSet>(
                `SELECT ${columns} FROM assistant.evaluation_sets WHERE ${visible}
                 AND ($2::uuid IS NULL OR id < $2) ORDER BY id DESC LIMIT 21`,
                [principal.tenantId, cursor],
            );
            return {
                items: rows.slice(0, 20),
                nextCursor: rows.length > 20 ? (rows[19]?.id ?? null) : null,
            };
        }

        const { rows } = await this.pool.query<
            EvaluationSet & { selected: EvaluationSetVersion | null }
        >(
            `SELECT ${columns}, (SELECT jsonb_build_object('version', v.version, 'createdAt', v.created_at, 'members', v.members)
              FROM assistant.evaluation_set_versions v WHERE v.set_id=s.id AND v.version=$3) AS selected
             FROM assistant.evaluation_sets s WHERE ${visible} AND s.id=$2`,
            [principal.tenantId, id, version],
        );
        const row = rows[0];
        if (!row || (version !== null && !row.selected)) throw notFound();
        const resolved = await this.resolve(
            this.pool,
            principal.tenantId,
            row.selected?.members ?? row.members,
        );
        return { ...row, resolved };
    }

    async write(input: unknown, principal: VerifiedPrincipal) {
        this.authorize(principal);
        const parsed = command.safeParse(input);
        if (!parsed.success) throw invalid();
        const data = parsed.data;
        if (data.action === "create") {
            try {
                assertSensitiveInputSafe({ name: data.name });
            } catch (error) {
                if (!(error instanceof SensitiveDataError)) throw error;
                throw invalid("用例集名称包含敏感内容。");
            }
        }
        const client = await this.pool.connect();
        try {
            await client.query("BEGIN");
            const id = data.action === "create" ? randomUUID() : data.id;
            if (data.action === "create") {
                const resolved = await this.resolve(client, principal.tenantId, data.members, true);
                if (resolved.some(({ material }) => !material))
                    throw invalid("有用例版本已失效或不可用。");
                await client.query(
                    "INSERT INTO assistant.evaluation_sets(id,tenant_id,name,creator,members) VALUES ($1,$2,$3,$4,$5)",
                    [id, principal.tenantId, data.name, principal.id, JSON.stringify(data.members)],
                );
            } else {
                const { rows } = await client.query<EvaluationSet>(
                    `SELECT ${columns} FROM assistant.evaluation_sets WHERE ${visible} AND id=$2 FOR UPDATE`,
                    [principal.tenantId, id],
                );
                const row = rows[0];
                if (!row) throw notFound();
                if (row.revision !== data.revision) throw conflict();
                const selection = data.action === "save" ? data.members : row.members;
                if (data.action === "publish" && selection.length === 0)
                    throw invalid("请先添加已发布的用例。");
                const resolved = await this.resolve(client, principal.tenantId, selection, true);
                if (resolved.some(({ material }) => !material))
                    throw invalid("有用例版本已失效或不可用。");
                if (data.action === "save") {
                    await client.query(
                        "UPDATE assistant.evaluation_sets SET members=$2,revision=revision+1 WHERE id=$1",
                        [id, JSON.stringify(selection)],
                    );
                } else {
                    await client.query(
                        "INSERT INTO assistant.evaluation_set_versions(set_id,version,members) VALUES ($1,$2,$3)",
                        [id, row.publishedVersion + 1, JSON.stringify(selection)],
                    );
                    await client.query(
                        "UPDATE assistant.evaluation_sets SET published_version=published_version+1,revision=revision+1 WHERE id=$1",
                        [id],
                    );
                }
            }
            await client.query(
                `INSERT INTO assistant.audit_events(id,owner_id,tenant_id,action,resource_id,outcome)
                 VALUES ($1,$2,$3,$4,$5,'success')`,
                [
                    randomUUID(),
                    principal.id,
                    principal.tenantId,
                    `run.evaluation.set.${data.action}`,
                    id,
                ],
            );
            await client.query("COMMIT");
            return { id };
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    async purgeExpired() {
        await this.pool.query(
            `DELETE FROM assistant.evaluation_sets WHERE created_at <= ${cutoff}`,
        );
    }

    private authorize(principal: VerifiedPrincipal) {
        if (!principal.permissionScopes.includes("platform:admin")) throw forbidden();
    }

    /** 独立保留成员引用，使来源到期后仍能显示该成员已失效。 */
    private async resolve(
        db: Pick<Pool, "query">,
        tenantId: string,
        selection: EvaluationSetMember[],
        lock = false,
    ) {
        if (selection.length === 0) return [];
        const { rows } = await db.query<EvaluationSetMember & { material: EvaluationMaterial }>(
            `SELECT v.case_id AS "caseId", v.version, v.material
             FROM jsonb_to_recordset($2::jsonb) AS m("caseId" uuid, version integer)
             JOIN assistant.evaluation_cases c ON c.id=m."caseId"
             JOIN assistant.evaluation_versions v ON v.case_id=c.id AND v.version=m.version
             WHERE c.${visible} AND c.status='ready'${lock ? " FOR SHARE OF c, v" : ""}`,
            [tenantId, JSON.stringify(selection)],
        );
        const materialById = new Map(rows.map((row) => [row.caseId, row.material]));
        return selection.map((member) => ({
            ...member,
            material: materialById.get(member.caseId.toLowerCase()) ?? null,
        }));
    }
}
