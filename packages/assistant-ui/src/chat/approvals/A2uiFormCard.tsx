/**
 * urn:assistant:a2ui:forms:1 的原生表单渲染。
 * 不注入 HTML、URL、脚本或可调用函数，仅使用 contracts 中的组件类型。
 */

import { OperationFeedback } from "../../components/OperationFeedback.js";
import { Empty, Button, Checkbox, Form, Input, InputNumber, Select, Space, Tag } from "antd";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
    a2uiFormSchema,
    validateFormValues,
    type A2uiFormAction,
    type FormValues,
} from "@assistant/contracts";
import type { ApprovalRequest } from "../state/types.js";

/**
 * 将 interrupt 附带的 A2UI surface 渲染为 Ant Design Form，
 * 提交时产出 A2uiFormAction 供 resumeRun 使用。
 */
export function A2uiFormCard({
    approval,
    onDecision,
}: {
    approval: ApprovalRequest;
    onDecision: (
        approval: ApprovalRequest,
        decision: "approved" | "rejected",
        form?: A2uiFormAction,
    ) => void;
}) {
    const [form] = Form.useForm<FormValues>();
    const [error, setError] = useState<string>();
    const sending = useRef(false);
    const [now, setNow] = useState(Date.now);

    // 审批回到 pending 时允许再次提交（例如 resume 失败回滚）。
    useEffect(() => {
        if (approval.status === "pending") sending.current = false;
    }, [approval.status]);

    // expiresAt 到达后刷新 now，使 expired 与 Tag 状态无需轮询。
    useEffect(() => {
        if (approval.expiresAt === undefined) return;
        const remaining = Date.parse(approval.expiresAt) - Date.now();
        if (remaining <= 0) return;
        const timer = window.setTimeout(() => setNow(Date.now()), remaining + 1);
        return () => window.clearTimeout(timer);
    }, [approval.expiresAt]);

    const result = a2uiFormSchema.safeParse(approval.form);
    if (!result.success)
        return (
            <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="表单格式不受支持，请在业务页面完成操作。"
            />
        );

    const surface = result.data;
    const componentMessage = surface.messages.find((message) => "updateComponents" in message);
    const dataMessage = surface.messages.find((message) => "updateDataModel" in message);
    const components =
        componentMessage && "updateComponents" in componentMessage
            ? componentMessage.updateComponents.components
            : [];
    const initialValues =
        dataMessage && "updateDataModel" in dataMessage
            ? dataMessage.updateDataModel.value.values
            : {};

    const pending = approval.status === "pending";
    const expired =
        pending && approval.expiresAt !== undefined && Date.parse(approval.expiresAt) <= now;
    const disabled = !pending || expired;

    /** 校验通过后构造 A2uiFormAction；sending 防止双击与重复 onFinish。 */
    const submit = (values: unknown) => {
        if (sending.current || disabled) return;
        try {
            const cleaned = Object.fromEntries(
                Object.entries(values as Record<string, unknown>).filter(
                    ([, value]) => value !== undefined,
                ),
            );
            const valid = validateFormValues(surface.schema, cleaned);
            setError(undefined);
            sending.current = true;
            onDecision(approval, "approved", {
                action: {
                    name: "submit",
                    sourceComponentId: "submit",
                    surfaceId: surface.surfaceId,
                    timestamp: new Date().toISOString(),
                    context: { values: valid },
                },
            });
        } catch {
            sending.current = false;
            setError("请检查必填项、字段类型和取值范围；表单总内容不能超过确认展示上限。");
        }
    };

    /**
     * 按 A2UI 组件树从 root 递归渲染；ancestors 限制深度并防止环引用。
     */
    const render = (id: string, ancestors: readonly string[] = []): ReactNode => {
        if (ancestors.includes(id) || ancestors.length > 5) return null;
        const component = components.find((item) => item.id === id);
        if (component === undefined) return null;

        switch (component.component) {
            case "Column":
                return (
                    <Space key={id} className="assistant-a2ui-column" orientation="vertical">
                        {component.children.map((child) => render(child, [...ancestors, id]))}
                    </Space>
                );
            case "Row":
                return (
                    <Space key={id} wrap>
                        {component.children.map((child) => render(child, [...ancestors, id]))}
                    </Space>
                );
            case "Text":
                return <strong key={id}>{component.text}</strong>;
            case "Button":
                return component.action.event.name === "submit" ? (
                    <Button
                        key={id}
                        type="primary"
                        htmlType="button"
                        disabled={disabled}
                        loading={approval.status === "submitting"}
                        onClick={() => form.submit()}
                    >
                        {component.text}
                    </Button>
                ) : (
                    <Button
                        key={id}
                        disabled={!pending || expired}
                        onClick={() => {
                            if (!sending.current) {
                                sending.current = true;
                                onDecision(approval, "rejected");
                            }
                        }}
                    >
                        {component.text}
                    </Button>
                );
            case "FormField": {
                const field = component.definition;

                // 字段必须在 schema.properties 中且 value.path 固定为 /values/{field}，防止伪造路径。
                if (
                    !Object.hasOwn(surface.schema.properties, component.field) ||
                    component.value.path !== `/values/${component.field}`
                )
                    return null;

                const label = field.title ?? component.field;
                let control: ReactNode;

                if (field.enum)
                    control = (
                        <Select
                            allowClear
                            options={field.enum.map((value) => ({ label: value, value }))}
                        />
                    );
                else if (field.type === "boolean") control = <Checkbox>{label}</Checkbox>;
                else if (field.type === "number" || field.type === "integer")
                    control = (
                        <InputNumber
                            style={{ width: "100%" }}
                            {...(field.minimum === undefined ? {} : { min: field.minimum })}
                            {...(field.maximum === undefined ? {} : { max: field.maximum })}
                            {...(field.type === "integer" ? { precision: 0 } : {})}
                        />
                    );
                else
                    control =
                        (field.maxLength ?? 0) > 300 ? (
                            <Input.TextArea rows={3} maxLength={field.maxLength} />
                        ) : (
                            <Input
                                {...(field.maxLength === undefined
                                    ? {}
                                    : { maxLength: field.maxLength })}
                            />
                        );

                return (
                    <Form.Item
                        key={id}
                        name={component.field}
                        label={label}
                        extra={field.description}
                        valuePropName={field.type === "boolean" ? "checked" : "value"}
                        rules={[
                            { required: component.required, message: `请填写${label}` },
                            {
                                validator: (_rule, value: unknown) => {
                                    if (value === undefined) return Promise.resolve();
                                    try {
                                        // 单字段校验与提交时同一套 schema 规则（partial=true）。
                                        validateFormValues(
                                            surface.schema,
                                            { [component.field]: value },
                                            true,
                                        );
                                        return Promise.resolve();
                                    } catch {
                                        return Promise.reject(
                                            new Error(`${label}的格式、长度或取值范围不符合要求。`),
                                        );
                                    }
                                },
                            },
                        ]}
                    >
                        {control}
                    </Form.Item>
                );
            }
        }
    };

    return (
        <section className="assistant-approval assistant-a2ui-form" aria-label="业务信息填写表单">
            <Tag>
                {expired
                    ? "已过期"
                    : approval.status === "approved"
                      ? "已提交"
                      : approval.status === "rejected"
                        ? "已取消"
                        : "填写业务信息"}
            </Tag>
            <p>
                来源：{surface.serverId} / {surface.toolName}
            </p>
            <p>{approval.message}</p>
            {error ? <OperationFeedback content={error} /> : null}
            <Form
                component="div"
                role="form"
                aria-label={surface.schema["x-a2ui-form"].title}
                form={form}
                layout="vertical"
                initialValues={initialValues}
                disabled={disabled}
                onFinish={submit}
                onKeyDown={(event) => {
                    // 仅在单行 Input 上 Enter 提交；Select/combobox 与 IME 组合输入不拦截。
                    if (
                        disabled ||
                        event.key !== "Enter" ||
                        event.nativeEvent.isComposing ||
                        !(event.target instanceof HTMLInputElement) ||
                        event.target.getAttribute("role") === "combobox"
                    )
                        return;
                    event.preventDefault();
                    form.submit();
                }}
            >
                {render("root")}
            </Form>
            {expired && pending ? (
                <Button onClick={() => onDecision(approval, "rejected")}>关闭过期表单</Button>
            ) : null}
            <small>提交后还需确认最终写入内容。请勿填写密码、密钥或访问令牌。</small>
        </section>
    );
}
