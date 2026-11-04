/** Chat模型Select模块，负责 chat/composer 下的实现。 */

import type { ModelDto } from "@assistant/contracts";
import { LoaderCircleIcon } from "lucide-react";
import { useState } from "react";
import { ModelBrandIcon } from "./model-brand-icons.js";
import {
    ModelSelectorRoot,
    ModelSelectorTrigger,
    ModelSelectorValue,
    ModelSelectorContent,
    ModelSelectorList,
    ModelSelectorEmpty,
    ModelSelectorGroup,
    ModelSelectorItem,
} from "../../components/model-selector.js";

/** 渲染Chat模型Select组件。 */
export function ChatModelSelect({
    models,
    modelsLoaded,
    modelBusy,
    modelId,
    disabled,
    hasPendingApproval,
    onRefreshModels,
    onChange,
}: {
    models: ModelDto[];
    modelsLoaded: boolean;
    modelBusy: boolean;
    modelId: string | null;
    disabled: boolean;
    hasPendingApproval: boolean;
    onRefreshModels: () => void;
    onChange: (modelId: string) => void;
}) {
    const [open, setOpen] = useState(false);
    const selected = models.find((model) => model.id === modelId);
    const label = selected
        ? selected.name + (selected.isDefault ? "（默认）" : "")
        : !modelsLoaded
          ? "加载模型…"
          : models.length === 0
            ? "未配置模型"
            : "选择模型";
    const blocked = disabled || modelBusy || !modelsLoaded || models.length === 0;
    const options = models.map((model) => ({
        id: model.id,
        name:
            model.name +
            (model.scope === "personal" ? " · 个人" : model.scope === "platform" ? " · 平台" : "") +
            (model.isDefault ? "（默认）" : ""),
        description: model.model,
        icon: <ModelBrandIcon provider={model.provider} />,
        keywords: [model.provider, model.model],
    }));

    return (
        <div
            className="assistant-ai-elements assistant-model-bar"
            title={hasPendingApproval ? "请先处理待确认操作" : "切换会话模型"}
        >
            <ModelSelectorRoot
                models={options}
                value={modelId ?? ""}
                open={!blocked && open}
                onOpenChange={(next) => {
                    setOpen(next && !blocked);
                    if (next && !blocked) onRefreshModels();
                }}
                onValueChange={(value) => {
                    if (
                        !blocked &&
                        value !== modelId &&
                        models.some((model) => model.id === value)
                    ) {
                        onChange(value);
                    }
                }}
            >
                <ModelSelectorTrigger
                    variant="ghost"
                    size="sm"
                    disabled={blocked}
                    aria-label={`切换会话模型：${label}`}
                    className="assistant-model-trigger"
                >
                    {modelBusy ? (
                        <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" />
                    ) : null}
                    <ModelSelectorValue
                        placeholder={label}
                        showEffort={false}
                        className="min-w-0 truncate"
                    />
                </ModelSelectorTrigger>
                <ModelSelectorContent
                    side="top"
                    align="end"
                    searchable={false}
                    className="assistant-ai-elements assistant-model-menu"
                >
                    <ModelSelectorList>
                        <ModelSelectorEmpty>未找到匹配的模型</ModelSelectorEmpty>
                        <ModelSelectorGroup>
                            {options.map((option) => (
                                <ModelSelectorItem key={option.id} model={option} />
                            ))}
                        </ModelSelectorGroup>
                    </ModelSelectorList>
                </ModelSelectorContent>
            </ModelSelectorRoot>
        </div>
    );
}
