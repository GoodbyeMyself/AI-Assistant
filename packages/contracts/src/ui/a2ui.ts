/**
 * A2UI v0.9 表单契约：JSON Schema 输入、组件树消息与 resume 动作校验。
 *
 * 字段与组件数量、序列化体积、敏感字段名均受平台上限约束；
 * MCP 侧 enum 字段以 allOf 形态序列化时由 preprocess 归一化后再校验。
 */
import { z } from "zod";

/** 平台内置表单 catalog URN，与 createSurface.catalogId 一致。 */
export const A2UI_FORM_CATALOG = "urn:assistant:a2ui:forms:1";

/** 表单字段键：合法标识符且禁止原型链污染常用键名。 */
const fieldName = z
    .string()
    .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/)
    .refine((name) => !["constructor", "prototype", "__proto__"].includes(name));

/** 用户提交值的标量类型上限，与 formValuesSchema 键数量上限配合约束 payload。 */
const scalar = z.union([z.string().max(10000), z.number().finite(), z.boolean()]);

/** 运行时表单值 record：最多 20 个字段，值仅为 string/number/boolean。 */
export const formValuesSchema = z
    .record(fieldName, scalar)
    .refine((value) => Object.keys(value).length <= 20);

/** JSON Schema 单字段定义；superRefine 保证约束项与 type 一致且边界合法。 */
const primitiveFieldSchema = z
    .object({
        type: z.enum(["string", "number", "integer", "boolean"]),
        title: z.string().min(1).max(100).optional(),
        description: z.string().max(500).optional(),
        minLength: z.number().int().min(0).max(10000).optional(),
        maxLength: z.number().int().min(0).max(10000).optional(),
        minimum: z.number().finite().optional(),
        maximum: z.number().finite().optional(),
        enum: z.array(z.string().max(300)).min(1).max(100).optional(),
    })
    .strict()
    .superRefine((field, ctx) => {
        if (
            field.type !== "string" &&
            (field.enum || field.minLength !== undefined || field.maxLength !== undefined)
        )
            ctx.addIssue({ code: "custom", message: "String constraints require a string field." });

        if (
            !["number", "integer"].includes(field.type) &&
            (field.minimum !== undefined || field.maximum !== undefined)
        )
            ctx.addIssue({
                code: "custom",
                message: "Numeric constraints require a numeric field.",
            });

        if (
            (field.minLength ?? 0) > (field.maxLength ?? 10000) ||
            (field.minimum ?? -Infinity) > (field.maximum ?? Infinity)
        )
            ctx.addIssue({ code: "custom", message: "Invalid field bounds." });
    });

// MCP SDK 将 string 边界与 enum 的 intersection 序列化为 allOf；
// 此处仅接受该固定形态，其它组合仍走 primitiveFieldSchema 拒绝。
const fieldSchema = z.preprocess((input) => {
    if (!input || typeof input !== "object" || Array.isArray(input) || !("allOf" in input))
        return input;

    const intersection = z
        .object({
            allOf: z.tuple([
                z
                    .object({
                        type: z.literal("string"),
                        minLength: z.number().optional(),
                        maxLength: z.number().optional(),
                    })
                    .strict(),
                z.object({ type: z.literal("string"), enum: z.array(z.string()) }).strict(),
            ]),
            title: z.string().optional(),
            description: z.string().optional(),
        })
        .safeParse(input);
    if (!intersection.success) return input;

    // 展平 allOf 为单一 object，便于与手写 primitiveFieldSchema 对齐校验。
    const { allOf, ...annotations } = intersection.data;
    return { ...allOf[0], ...allOf[1], ...annotations };
}, primitiveFieldSchema);

/** MCP/Tool 提交的表单 JSON Schema；须含 x-a2ui-form 扩展且禁止收集凭证类字段名。 */
export const a2uiFormInputSchema = z
    .object({
        $schema: z.string().max(200).optional(),
        type: z.literal("object"),
        additionalProperties: z.literal(false),
        properties: z.record(fieldName, fieldSchema),
        required: z.array(fieldName).max(20).optional(),
        "x-a2ui-form": z
            .object({ version: z.literal(1), title: z.string().min(1).max(100) })
            .strict(),
        title: z.string().max(100).optional(),
        description: z.string().max(500).optional(),
    })
    .strict()
    .superRefine((schema, ctx) => {
        const keys = Object.keys(schema.properties);

        if (
            keys.length === 0 ||
            keys.length > 20 ||
            schema.required?.some((key) => !keys.includes(key))
        )
            ctx.addIssue({ code: "custom", message: "Unsupported form fields." });

        // 聊天内表单不得收集密码、Token 等凭证，按字段名模式拦截。
        if (keys.some((key) => /password|passwd|secret|token|credential|api_?key/i.test(key)))
            ctx.addIssue({
                code: "custom",
                message: "Credentials cannot be collected in chat forms.",
            });

        if (JSON.stringify(schema).length > 32768)
            ctx.addIssue({ code: "custom", message: "Form schema exceeds the size limit." });
    });

export type A2uiFormInput = z.infer<typeof a2uiFormInputSchema>;
export type FormValues = z.infer<typeof formValuesSchema>;

/**
 * 按表单 JSON Schema 校验用户提交值；partial 为 true 时非 required 字段可省略。
 */
export function validateFormValues(
    schema: A2uiFormInput,
    input: unknown,
    partial = false,
): FormValues {
    const values = formValuesSchema.parse(input);

    // 写入确认 UI 有展示体积上限，超出则拒绝而非截断。
    if (JSON.stringify(values, null, 2).length > 5000)
        throw new Error("Form values exceed the write confirmation display limit.");

    // 逐字段构造运行时 Zod 形状，与 schema.properties 定义保持一致。
    const shape: Record<string, z.ZodType> = {};
    for (const [key, field] of Object.entries(schema.properties)) {
        let validator: z.ZodType;

        if (field.type === "string") {
            const text = z
                .string()
                .min(field.minLength ?? 0)
                .max(field.maxLength ?? 10000);
            validator = field.enum ? z.intersection(text, z.enum(field.enum)) : text;
        } else if (field.type === "boolean") {
            validator = z.boolean();
        } else {
            let number = field.type === "integer" ? z.number().int() : z.number().finite();
            if (field.minimum !== undefined) number = number.min(field.minimum);
            if (field.maximum !== undefined) number = number.max(field.maximum);
            validator = number;
        }

        shape[key] = !partial && schema.required?.includes(key) ? validator : validator.optional();
    }

    return formValuesSchema.parse(z.object(shape).strict().parse(values));
}

const id = z.string().min(1).max(250);

/** FormField 数据绑定路径须指向 /values/{fieldName}。 */
const binding = z
    .object({ path: z.string().regex(/^\/values\/[a-zA-Z][a-zA-Z0-9_]{0,63}$/) })
    .strict();

/** 受控组件联合：布局、展示、字段绑定与 submit/cancel 按钮。 */
export const a2uiFormComponentSchema = z.discriminatedUnion("component", [
    z.object({ id, component: z.enum(["Column", "Row"]), children: z.array(id).max(25) }).strict(),
    z.object({ id, component: z.literal("Text"), text: z.string().max(500) }).strict(),
    z
        .object({
            id,
            component: z.literal("FormField"),
            field: fieldName,
            value: binding,
            definition: primitiveFieldSchema,
            required: z.boolean(),
        })
        .strict(),
    z
        .object({
            id,
            component: z.literal("Button"),
            text: z.string().max(100),
            action: z
                .object({
                    event: z
                        .object({
                            name: z.enum(["submit", "cancel"]),
                            context: z
                                .object({
                                    values: z.object({ path: z.literal("/values") }).strict(),
                                })
                                .strict()
                                .optional(),
                        })
                        .strict(),
                })
                .strict(),
        })
        .strict(),
]);

/** v0.9 单条表面协议消息：建表、组件树或数据模型更新。 */
export const a2uiFormMessageSchema = z.union([
    z
        .object({
            version: z.literal("v0.9"),
            createSurface: z
                .object({ surfaceId: id, catalogId: z.literal(A2UI_FORM_CATALOG) })
                .strict(),
        })
        .strict(),
    z
        .object({
            version: z.literal("v0.9"),
            updateComponents: z
                .object({ surfaceId: id, components: z.array(a2uiFormComponentSchema).max(25) })
                .strict(),
        })
        .strict(),
    z
        .object({
            version: z.literal("v0.9"),
            updateDataModel: z
                .object({
                    surfaceId: id,
                    path: z.literal("/"),
                    value: z.object({ values: formValuesSchema }).strict(),
                })
                .strict(),
        })
        .strict(),
]);

/**
 * 完整 interrupt 表单载荷：schema + 三条消息 + 来源 MCP 标识与 schema 摘要 digest。
 *
 * superRefine 校验组件树与 schema 字段一一对应，并与初始 dataModel 值一致。
 */
export const a2uiFormSchema = z
    .object({
        surfaceId: id,
        schema: a2uiFormInputSchema,
        messages: z.array(a2uiFormMessageSchema).length(3),
        serverId: z.string().min(1).max(64),
        toolName: z.string().min(1).max(128),
        schemaDigest: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .strict()
    .superRefine((form, ctx) => {
        const invalid = () =>
            ctx.addIssue({
                code: "custom",
                message: "Invalid A2UI form surface or component bindings.",
            });

        // 三条 v0.9 消息须依次为 createSurface、updateComponents、updateDataModel。
        const [create, update, data] = form.messages;
        if (
            !create ||
            !("createSurface" in create) ||
            !update ||
            !("updateComponents" in update) ||
            !data ||
            !("updateDataModel" in data)
        ) {
            invalid();
            return;
        }

        if (
            [
                create.createSurface.surfaceId,
                update.updateComponents.surfaceId,
                data.updateDataModel.surfaceId,
            ].some((id) => id !== form.surfaceId)
        )
            invalid();

        const components = new Map(
            update.updateComponents.components.map((component) => [component.id, component]),
        );

        if (
            components.size !== update.updateComponents.components.length ||
            components.get("root")?.component !== "Column"
        )
            invalid();

        const visitedFields = new Set<string>();

        // FormField 必须与 schema.properties 定义、required 及 binding 路径完全一致。
        for (const component of components.values()) {
            if (component.component === "FormField") {
                if (
                    visitedFields.has(component.field) ||
                    component.value.path !== `/values/${component.field}` ||
                    JSON.stringify(component.definition) !==
                        JSON.stringify(form.schema.properties[component.field]) ||
                    component.required !==
                        (form.schema.required?.includes(component.field) ?? false)
                )
                    invalid();
                visitedFields.add(component.field);
            }

            // 按钮 id 须与 event.name 一致；submit 必须绑定整表 /values 路径。
            if (
                component.component === "Button" &&
                (component.id !== component.action.event.name ||
                    (component.id === "submit" &&
                        component.action.event.context?.values.path !== "/values"))
            )
                invalid();
        }

        if (
            visitedFields.size !== Object.keys(form.schema.properties).length ||
            components.get("submit")?.component !== "Button" ||
            components.get("cancel")?.component !== "Button"
        )
            invalid();
        const reached = new Set<string>();

        // 从 root 遍历布局树：防环、深度上限，并确认每个组件 id 可达。
        const visit = (id: string, ancestors: readonly string[]): void => {
            if (
                ancestors.includes(id) ||
                reached.has(id) ||
                ancestors.length > 5 ||
                !components.has(id)
            ) {
                invalid();
                return;
            }
            reached.add(id);
            const component = components.get(id)!;
            if (component.component === "Column" || component.component === "Row")
                component.children.forEach((child) => visit(child, [...ancestors, id]));
        };
        visit("root", []);
        if (reached.size !== components.size) invalid();

        // 初始 dataModel 须能通过 partial 校验，与 resume 前展示值一致。
        try {
            validateFormValues(form.schema, data.updateDataModel.value.values, true);
        } catch {
            invalid();
        }
    });

export type A2uiForm = z.infer<typeof a2uiFormSchema>;

/** 用户点击 submit/cancel 后回传的动作信封，供 resumeRunRequestSchema 消费。 */
export const a2uiFormActionSchema = z
    .object({
        action: z
            .object({
                name: z.enum(["submit", "cancel"]),
                surfaceId: id,
                sourceComponentId: z.enum(["submit", "cancel"]),
                timestamp: z.iso.datetime({ offset: true }),
                context: z.object({ values: formValuesSchema }).strict(),
            })
            .strict(),
    })
    .strict();

export type A2uiFormAction = z.infer<typeof a2uiFormActionSchema>;

/**
 * 由 JSON Schema 与初始值生成完整 A2UI 表单表面（三条标准消息 + 固定按钮文案）。
 *
 * 组件 id 与 createA2uiForm 约定固定（root、field:*、submit 等），最终经 a2uiFormSchema 复验。
 */
export function createA2uiForm(
    schema: A2uiFormInput,
    identity: Pick<A2uiForm, "surfaceId" | "serverId" | "toolName" | "schemaDigest">,
    values: FormValues,
): A2uiForm {
    const fields = Object.keys(schema.properties);

    const components: z.infer<typeof a2uiFormComponentSchema>[] = [
        {
            id: "root",
            component: "Column",
            children: ["title", ...fields.map((key) => `field:${key}`), "actions"],
        },
        { id: "title", component: "Text", text: schema["x-a2ui-form"].title },
        ...fields.map((key) => ({
            id: `field:${key}`,
            component: "FormField" as const,
            field: key,
            value: { path: `/values/${key}` },
            definition: schema.properties[key]!,
            required: schema.required?.includes(key) ?? false,
        })),
        { id: "actions", component: "Row", children: ["submit", "cancel"] },
        {
            id: "submit",
            component: "Button",
            text: "提交并核对",
            action: { event: { name: "submit", context: { values: { path: "/values" } } } },
        },
        { id: "cancel", component: "Button", text: "取消", action: { event: { name: "cancel" } } },
    ];

    return a2uiFormSchema.parse({
        ...identity,
        schema,
        messages: [
            {
                version: "v0.9",
                createSurface: { surfaceId: identity.surfaceId, catalogId: A2UI_FORM_CATALOG },
            },
            { version: "v0.9", updateComponents: { surfaceId: identity.surfaceId, components } },
            {
                version: "v0.9",
                updateDataModel: {
                    surfaceId: identity.surfaceId,
                    path: "/",
                    value: { values: validateFormValues(schema, values, true) },
                },
            },
        ],
    });
}
