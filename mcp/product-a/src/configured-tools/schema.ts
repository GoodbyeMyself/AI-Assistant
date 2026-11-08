/**
 * Tool YAML 支持的 JSON Schema 子集编译为 Zod，
 * 以及 output 字段投影（不执行表达式）。
 */

import { z } from "zod";

const fieldName = z
    .string()
    .regex(/^[a-zA-Z][a-zA-Z0-9_]*$/)
    .refine((name) => !["constructor", "prototype", "__proto__"].includes(name));
const mapping = z.record(fieldName, fieldName);
const nodeDefinition = z
    .object({
        type: z.enum(["object", "array", "string", "number", "integer", "boolean"]),
        additionalProperties: z.literal(false).optional(),
        required: z.array(fieldName).optional(),
        properties: z.record(fieldName, z.unknown()).optional(),
        items: z.unknown().optional(),
        minLength: z.number().int().min(0).max(10000).optional(),
        maxLength: z.number().int().min(0).max(10000).optional(),
        minimum: z.number().optional(),
        maximum: z.number().optional(),
        maxItems: z.number().int().min(0).max(1000).optional(),
        enum: z.array(z.string()).min(1).optional(),
    })
    .strict();

/**
 * 将 YAML 中的 JSON Schema 节点编译为 Zod。
 * 未列入白名单的关键字在启动期直接失败。
 */
export function compileSchema(raw: unknown, depth = 0): z.ZodType {
    const annotated = z
        .object({
            title: z.string().min(1).max(100).optional(),
            description: z.string().max(500).optional(),
            "x-csv-draft": z
                .object({
                    preflightTool: z.string().min(1).max(100),
                    columns: z.record(z.string(), z.string().min(1).max(100)),
                })
                .strict()
                .optional(),
            "x-a2ui-form": z
                .object({ version: z.literal(1), title: z.string().min(1).max(100) })
                .strict()
                .optional(),
        })
        .passthrough()
        .parse(raw);
    const {
        title,
        description,
        "x-a2ui-form": form,
        "x-csv-draft": draft,
        ...validation
    } = annotated;
    if (form !== undefined && (depth !== 0 || validation["type"] !== "object"))
        throw new Error("Form declarations are only supported on root object inputs.");
    if (draft !== undefined && (depth !== 0 || validation["type"] !== "object"))
        throw new Error("CSV draft declarations require a root object.");
    return compileCoreSchema(validation, depth).meta({
        ...(draft === undefined ? {} : { "x-csv-draft": draft }),
        ...(title === undefined ? {} : { title }),
        ...(description === undefined ? {} : { description }),
        ...(form === undefined ? {} : { "x-a2ui-form": form }),
    });
}

/** 递归编译 object/array/string 等核心类型节点。 */
function compileCoreSchema(raw: unknown, depth = 0): z.ZodType {
    if (depth > 8) throw new Error("Schema nesting exceeds 8.");
    const node = nodeDefinition.parse(raw);
    const allowed: Record<string, string[]> = {
        object: ["properties", "required", "additionalProperties"],
        array: ["items", "maxItems"],
        string: ["minLength", "maxLength", "enum"],
        number: ["minimum", "maximum"],
        integer: ["minimum", "maximum"],
        boolean: [],
    };
    if (Object.keys(node).some((key) => key !== "type" && !allowed[node.type]?.includes(key)))
        throw new Error("Schema keyword does not match type.");
    switch (node.type) {
        case "object": {
            if (node.additionalProperties !== false || node.properties === undefined)
                throw new Error("Objects require properties and additionalProperties: false.");
            const required = new Set(node.required ?? []);
            if ([...required].some((key) => !Object.hasOwn(node.properties!, key)))
                throw new Error("Unknown required property.");
            const shape: Record<string, z.ZodType> = {};
            for (const [key, child] of Object.entries(node.properties)) {
                const schema = compileSchema(child, depth + 1);
                shape[key] = required.has(key) ? schema : schema.optional();
            }
            return z.object(shape).strict();
        }
        case "array":
            if (node.items === undefined) throw new Error("Array requires items.");
            return z.array(compileSchema(node.items, depth + 1)).max(node.maxItems ?? 1000);
        case "string": {
            const schema = z
                .string()
                .min(node.minLength ?? 0)
                .max(node.maxLength ?? 10000);
            return node.enum === undefined ? schema : z.intersection(schema, z.enum(node.enum));
        }
        case "integer":
        case "number": {
            let schema = node.type === "integer" ? z.number().int() : z.number();
            if (node.minimum !== undefined) schema = schema.min(node.minimum);
            if (node.maximum !== undefined) schema = schema.max(node.maximum);
            return schema;
        }
        case "boolean":
            return z.boolean();
    }
}

export const toolDefinition = z
    .object({
        name: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
        description: z.string().min(1).max(2000),
        risk: z.enum(["read", "write", "destructive"]),
        inputSchema: z.unknown(),
        request: z
            .object({
                method: z.enum(["GET", "POST", "PUT", "DELETE"]),
                path: z.string().regex(/^\/[a-zA-Z0-9_/{\}-]+$/),
                mergeFrom: z
                    .object({ fields: z.array(fieldName).min(1).max(40) })
                    .strict()
                    .optional(),
                pathParams: mapping.default({}),
                query: mapping.default({}),
                body: mapping.default({}),
            })
            .strict(),
        response: z
            .object({
                wrap: fieldName.optional(),
                project: z.boolean().default(false),
                successPath: z
                    .string()
                    .regex(/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)*$/)
                    .optional(),
                dataPath: z
                    .string()
                    .regex(/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)*$/)
                    .optional(),
                outputSchema: z.unknown(),
                protection: z
                    .array(
                        z
                            .object({
                                path: z
                                    .string()
                                    .regex(
                                        /^[a-zA-Z][a-zA-Z0-9_]*(\.(?:[a-zA-Z][a-zA-Z0-9_]*|\*))*$/,
                                    )
                                    .max(200),
                                action: z.enum(["remove", "mask"]),
                            })
                            .strict(),
                    )
                    .max(64)
                    .default([]),
            })
            .strict(),
    })
    .strict();
export type ConfiguredTool = z.infer<typeof toolDefinition>;

/**
 * 按 outputSchema 声明裁剪网关结果字段；
 * 数组/对象递归投影，不评估表达式。
 */
export function projectResult(value: unknown, rawSchema: unknown): unknown {
    const schema = nodeDefinition.parse(rawSchema);
    if (schema.type === "array" && Array.isArray(value))
        return value.map((item) => projectResult(item, schema.items));
    if (
        schema.type === "object" &&
        value !== null &&
        typeof value === "object" &&
        !Array.isArray(value)
    ) {
        return Object.fromEntries(
            Object.entries(schema.properties ?? {})
                .filter(([key]) => Object.hasOwn(value, key))
                .map(([key, child]) => [
                    key,
                    projectResult((value as Record<string, unknown>)[key], child),
                ]),
        );
    }
    return value;
}
