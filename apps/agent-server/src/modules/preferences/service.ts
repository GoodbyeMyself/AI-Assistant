/** 持久化本人表达偏好，所有查询均绑定已认证租户与用户。 */
import type { Pool } from "pg";
import type { VerifiedPrincipal } from "@assistant/context";
import {
    expressionPreferencesSchema,
    saveExpressionPreferencesSchema,
    type ExpressionPreferences,
} from "@assistant/contracts";
import { ServiceError } from "../../shared/errors.js";

const defaults: ExpressionPreferences = {
    language: "auto",
    length: "auto",
    presentation: "auto",
};

export class ExpressionPreferencesService {
    constructor(private readonly pool: Pool) {}

    /** 偏好与当前部署数据库同生命周期，用户主动删除前持续保留。 */
    async initialize(): Promise<void> {
        await this.pool.query(`
            CREATE TABLE IF NOT EXISTS assistant.expression_preferences (
                tenant_id TEXT NOT NULL,
                principal_id TEXT NOT NULL,
                preferences JSONB NOT NULL,
                PRIMARY KEY (tenant_id, principal_id)
            )
        `);
    }

    /** 只读取当前主体偏好，缺省时使用自动表达。 */
    async read(principal: VerifiedPrincipal): Promise<ExpressionPreferences> {
        const result = await this.pool.query<{ preferences: unknown }>(
            "SELECT preferences FROM assistant.expression_preferences WHERE tenant_id=$1 AND principal_id=$2",
            [principal.tenantId, principal.id],
        );
        return expressionPreferencesSchema.parse(result.rows[0]?.preferences ?? defaults);
    }

    /** 完整替换本人偏好，拒绝未知字段和未明确确认的请求。 */
    async save(principal: VerifiedPrincipal, input: unknown): Promise<ExpressionPreferences> {
        const parsed = saveExpressionPreferencesSchema.safeParse(input);
        if (!parsed.success) {
            throw new ServiceError("INVALID_INPUT", "请确认并选择有效的表达偏好。", 400);
        }
        await this.pool.query(
            `INSERT INTO assistant.expression_preferences (tenant_id, principal_id, preferences)
             VALUES ($1,$2,$3::jsonb)
             ON CONFLICT (tenant_id, principal_id) DO UPDATE SET preferences=EXCLUDED.preferences`,
            [principal.tenantId, principal.id, JSON.stringify(parsed.data.preferences)],
        );
        return parsed.data.preferences;
    }

    /** 删除当前主体全部偏好，后续运行恢复默认表达。 */
    async remove(principal: VerifiedPrincipal): Promise<void> {
        await this.pool.query(
            "DELETE FROM assistant.expression_preferences WHERE tenant_id=$1 AND principal_id=$2",
            [principal.tenantId, principal.id],
        );
    }
}

/** 从固定枚举生成有限的表达背景，当前轮明确要求优先。 */
export function expressionPreferencesContext(preferences: ExpressionPreferences): string {
    const language = { auto: "", "zh-CN": "使用简体中文", en: "使用英文" };
    const length = { auto: "", concise: "回答简洁", detailed: "回答详细" };
    const presentation = { auto: "", paragraphs: "优先使用段落", list: "优先使用列表" };
    const items = [
        language[preferences.language],
        length[preferences.length],
        presentation[preferences.presentation],
    ].filter(Boolean);
    return items.length
        ? `【本人表达偏好】${items.join("，")}。本轮用户明确要求优先；仅调整表达方式。
`
        : "";
}
