import type { ModelDto } from "@assistant/contracts";
import { Select } from "antd";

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
  return (
    <div className="assistant-model-bar assistant-model-bar--in-rail">
      <Select
        aria-label="切换会话模型"
        className="assistant-model-select"
        size="small"
        variant="outlined"
        popupMatchSelectWidth={false}
        listHeight={280}
        style={{ width: "auto", maxWidth: 168 }}
        placeholder={modelsLoaded && models.length === 0 ? "未配置模型" : "模型"}
        value={modelId}
        loading={modelBusy || !modelsLoaded}
        disabled={disabled}
        options={models.map((m) => ({
          value: m.id,
          label: m.name + (m.isDefault ? "（默认）" : ""),
        }))}
        onOpenChange={(open) => {
          if (open) onRefreshModels();
        }}
        onChange={onChange}
      />
      {hasPendingApproval && (
        <span className="assistant-model-bar-hint">请先处理待确认操作</span>
      )}
    </div>
  );
}
