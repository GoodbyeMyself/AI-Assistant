/** 将 CSV 来源投影为可编辑草稿，并拒绝过期版本的修改。 */

import type { ApprovedMcpTool } from "@assistant/mcp-client-runtime";
import type { parseSingleRecordCsv } from "./single-record-csv.js";

type SourceCell = ReturnType<typeof parseSingleRecordCsv>[number];

interface DraftField {
    key: string;
    source: SourceCell | null;
    value: string;
    editReason: string | null;
}

export interface CsvDraft {
    binding?: ReturnType<typeof csvDraftBinding>;
    submission?: "unknown" | "succeeded";
    preflight?: {
        confirmationId: string;
        toolSchemaDigest: string;
        arguments: Record<string, string | number | boolean>;
    };
    version: number;
    fields: DraftField[];
}

/** 按调用方提供的已批准字段映射生成草稿，缺失列留给用户填写。 */
export function createCsvDraft(
    cells: readonly SourceCell[],
    mapping: Readonly<Record<string, string>>,
): CsvDraft {
    const byHeader = new Map(cells.map((cell) => [cell.header, cell]));
    return {
        version: 1,
        fields: Object.entries(mapping).map(([key, header]) => {
            const source = byHeader.get(header) ?? null;
            return { key, source, value: source?.value ?? "", editReason: null };
        }),
    };
}

/** 应用当前版本的人工修改，保留用于核对的原始单元格。 */
export function editCsvDraft(
    draft: CsvDraft,
    version: number,
    edits: Readonly<Record<string, { value: string; reason: string }>>,
): CsvDraft {
    if (draft.version !== version) {
        throw new Error("草稿已修改，请重新加载后编辑。");
    }

    const keys = new Set(draft.fields.map(({ key }) => key));
    for (const [key, edit] of Object.entries(edits)) {
        if (!keys.has(key) || !edit.reason.trim()) {
            throw new Error("只能编辑草稿已有字段，且必须填写修改依据。");
        }
    }

    return {
        ...(draft.binding ? { binding: draft.binding } : {}),
        version: draft.version + 1,
        fields: draft.fields.map((field) => {
            if (!Object.hasOwn(edits, field.key)) return field;
            const edit = edits[field.key]!;
            return { ...field, value: edit.value, editReason: edit.reason.trim() };
        }),
    };
}

/** 将 JSON Schema 对象节点收窄为可读取的字段表。 */
function schemaObject(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
}

/** 从已审批的写入工具读取映射，并限制映射目标为已声明的参数。 */
export function csvDraftBinding(tool: ApprovedMcpTool) {
    const declaration = tool.inputSchema["x-csv-draft"];
    if (tool.riskLevel !== "write" || !declaration || typeof declaration !== "object") {
        throw new Error("该工具未声明 CSV 草稿。");
    }
    const { columns, preflightTool } = declaration as Record<string, unknown>;
    if (
        !columns ||
        typeof columns !== "object" ||
        Array.isArray(columns) ||
        typeof preflightTool !== "string" ||
        !preflightTool
    ) {
        throw new Error("CSV 草稿声明无效。");
    }

    const properties = schemaObject(tool.inputSchema["properties"]);
    const entries = Object.entries(columns);
    if (
        !entries.length ||
        entries.some(
            ([key, header]) =>
                !Object.hasOwn(properties, key) || typeof header !== "string" || !header.trim(),
        )
    ) {
        throw new Error("CSV 草稿列映射无效。");
    }
    return {
        serverId: tool.serverId,
        toolName: tool.name,
        schemaDigest: tool.schemaDigest,
        preflightTool,
        columns: Object.fromEntries(entries) as Record<string, string>,
    };
}

/** 按工具声明转换 CSV 字符串，不静默修正用户填写的值。 */
export function csvDraftArguments(draft: CsvDraft, tool: ApprovedMcpTool) {
    const properties = schemaObject(tool.inputSchema["properties"]);
    const requiredField = tool.inputSchema["required"];
    const required = new Set<unknown>(Array.isArray(requiredField) ? requiredField : []);
    const entries: Array<[string, string | number | boolean]> = [];
    for (const { key, value } of draft.fields) {
        if (value === "" && !required.has(key)) continue;

        const schema = schemaObject(properties[key]);
        if (schema["type"] === "string") {
            entries.push([key, value]);
        } else if (schema["type"] === "boolean" && (value === "true" || value === "false")) {
            entries.push([key, value === "true"]);
        } else if (
            schema["type"] === "integer" &&
            /^-?\d+$/.test(value) &&
            Number.isSafeInteger(Number(value))
        ) {
            entries.push([key, Number(value)]);
        } else {
            throw new Error(`CSV 字段 ${key} 的值与工具声明不符。`);
        }
        required.delete(key);
    }

    if (required.size) throw new Error("草稿缺少工具必填字段。");
    return Object.fromEntries(entries);
}
