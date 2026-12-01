/** 双端共享的本人表达偏好设置，保存前由用户明确确认。 */
import { Button, Flex, Modal, Select, Tooltip, message } from "antd";
import { IconFont } from "../components/IconFont.js";
import { useEffect, useId, useState } from "react";
import { expressionPreferencesSchema, type ExpressionPreferences } from "@assistant/contracts";

const defaults: ExpressionPreferences = { language: "auto", length: "auto", presentation: "auto" };

/** 通过认证端口查看、保存和撤回本人偏好。 */
export function ExpressionPreferencesSettings({
    request,
    inline = false,
}: {
    inline?: boolean;
    request: (input?: ExpressionPreferences | null) => Promise<ExpressionPreferences | null>;
}) {
    const fieldId = useId();
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(inline);
    const [loaded, setLoaded] = useState(!inline);
    const [value, setValue] = useState(defaults);
    const [messages, holder] = message.useMessage();

    useEffect(() => {
        if (!inline) return;
        let disposed = false;
        setBusy(true);
        setLoaded(false);
        void request()
            .then((result) => {
                if (!disposed) {
                    setValue(result ?? defaults);
                    setLoaded(true);
                }
            })
            .catch(() => {
                if (!disposed) void messages.error("表达偏好加载失败，请刷新页面重试。");
            })
            .finally(() => {
                if (!disposed) setBusy(false);
            });
        return () => {
            disposed = true;
        };
    }, [inline, request, messages]);

    /** 请求期间禁用表单，完成后关闭或显示加载结果。 */
    async function execute(input?: ExpressionPreferences | null) {
        setBusy(true);
        try {
            const result = await request(input);
            if (input === undefined) {
                setValue(result ?? defaults);
                setOpen(true);
            } else {
                if (inline) setValue(result ?? defaults);
                setOpen(false);
                void messages.success(input === null ? "已恢复默认表达设置" : "已保存个人表达偏好");
            }
        } catch {
            void messages.error("表达偏好操作失败，请重试。");
        } finally {
            setBusy(false);
        }
    }

    const fields = (
        <Flex vertical gap={inline ? 0 : 16}>
            <span className="expression-preferences-note">
                偏好会用于后续对话，直至你恢复默认。本轮明确要求优先。
            </span>
            <Flex vertical gap={inline ? 12 : 16} className="expression-preferences-row">
                <label htmlFor={fieldId + "-language"}>回答语言</label>
                <Select
                    id={fieldId + "-language"}
                    disabled={busy}
                    value={value.language}
                    options={[
                        { value: "auto", label: "跟随当前提问" },
                        { value: "zh-CN", label: "简体中文" },
                        { value: "en", label: "英文" },
                    ]}
                    onChange={(language) => setValue({ ...value, language })}
                />
            </Flex>
            <Flex vertical gap={inline ? 12 : 16} className="expression-preferences-row">
                <label htmlFor={fieldId + "-length"}>回答长度</label>
                <Select
                    id={fieldId + "-length"}
                    disabled={busy}
                    value={value.length}
                    options={[
                        { value: "auto", label: "自动" },
                        { value: "concise", label: "简洁" },
                        { value: "detailed", label: "详细" },
                    ]}
                    onChange={(length) => setValue({ ...value, length })}
                />
            </Flex>
            <Flex vertical gap={inline ? 12 : 16} className="expression-preferences-row">
                <label htmlFor={fieldId + "-presentation"}>展示方式</label>
                <Select
                    id={fieldId + "-presentation"}
                    disabled={busy}
                    value={value.presentation}
                    options={[
                        { value: "auto", label: "自动" },
                        { value: "paragraphs", label: "段落" },
                        { value: "list", label: "列表" },
                    ]}
                    onChange={(presentation) => setValue({ ...value, presentation })}
                />
            </Flex>
        </Flex>
    );

    if (inline)
        return (
            <>
                {holder}
                {fields}
                <Flex justify="end" wrap gap={8} className="expression-preferences-actions">
                    <Button disabled={busy || !loaded} onClick={() => void execute(null)}>
                        恢复默认
                    </Button>
                    <Button
                        type="primary"
                        disabled={!loaded}
                        loading={busy}
                        onClick={() => void execute(expressionPreferencesSchema.parse(value))}
                    >
                        确认保存
                    </Button>
                </Flex>
            </>
        );

    return (
        <>
            {holder}
            <Tooltip title="表达偏好">
                <Button
                    type="text"
                    icon={<IconFont name="settings" />}
                    aria-label="表达偏好"
                    disabled={busy}
                    onClick={() => void execute()}
                />
            </Tooltip>
            <Modal
                title="我的表达偏好"
                open={open}
                onCancel={() => !busy && setOpen(false)}
                footer={
                    <Flex justify="space-between">
                        <Button disabled={busy} onClick={() => void execute(null)}>
                            恢复默认
                        </Button>
                        <Button
                            type="primary"
                            loading={busy}
                            onClick={() => void execute(expressionPreferencesSchema.parse(value))}
                        >
                            确认保存
                        </Button>
                    </Flex>
                }
            >
                {fields}
            </Modal>
        </>
    );
}
