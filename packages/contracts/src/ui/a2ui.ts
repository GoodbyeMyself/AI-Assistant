/** a2ui模块，负责 src/ui 下的实现。 */

import { z } from "zod";

/** A2UI v0.9 envelope, with a deliberately small, native Ant Design catalog. */
export const A2UI_FORM_CATALOG = "urn:assistant:a2ui:forms:1";
const fieldName = z
    .string()
    .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/)
    .refine((name) => !["constructor", "prototype", "__proto__"].includes(name));
const scalar = z.union([z.string().max(10000), z.number().finite(), z.boolean()]);
export const formValuesSchema = z
    .record(fieldName, scalar)
    .refine((value) => Object.keys(value).length <= 20);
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
// The installed MCP SDK serializes z.intersection(string bounds, enum) as allOf.
// Accept only that exact intersection; arbitrary composition remains unsupported.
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
    const { allOf, ...annotations } = intersection.data;
    return { ...allOf[0], ...allOf[1], ...annotations };
}, primitiveFieldSchema);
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

/** 校验表单值。 */
export function validateFormValues(
    schema: A2uiFormInput,
    input: unknown,
    partial = false,
): FormValues {
    const values = formValuesSchema.parse(input);
    if (JSON.stringify(values, null, 2).length > 5000)
        throw new Error("Form values exceed the write confirmation display limit.");
    const shape: Record<string, z.ZodType> = {};
    for (const [key, field] of Object.entries(schema.properties)) {
        let validator: z.ZodType;
        if (field.type === "string") {
            const text = z
                .string()
                .min(field.minLength ?? 0)
                .max(field.maxLength ?? 10000);
            validator = field.enum ? z.intersection(text, z.enum(field.enum)) : text;
        } else if (field.type === "boolean") validator = z.boolean();
        else {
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
const binding = z
    .object({ path: z.string().regex(/^\/values\/[a-zA-Z][a-zA-Z0-9_]{0,63}$/) })
    .strict();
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
        /** 提供无效。 */
        const invalid = () =>
            ctx.addIssue({
                code: "custom",
                message: "Invalid A2UI form surface or component bindings.",
            });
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

        /** 遍历当前状态。 */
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
        try {
            validateFormValues(form.schema, data.updateDataModel.value.values, true);
        } catch {
            invalid();
        }
    });
export type A2uiForm = z.infer<typeof a2uiFormSchema>;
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

/** 创建A2ui表单。 */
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
