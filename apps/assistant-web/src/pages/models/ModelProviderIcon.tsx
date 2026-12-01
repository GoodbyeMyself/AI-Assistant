/** 供应商卡片和确认弹窗共用签名包内的品牌图标。 */
import { CloudServerOutlined } from "@ant-design/icons";
import type { ModelProviderDto } from "@assistant/contracts";

export function ModelProviderIcon({ provider }: { provider: Pick<ModelProviderDto, "iconPng"> }) {
    return (
        <span className="model-provider-icon" aria-hidden="true">
            <CloudServerOutlined />
            {provider.iconPng && (
                <img
                    key={provider.iconPng}
                    src={`data:image/png;base64,${provider.iconPng}`}
                    alt=""
                    width={40}
                    height={40}
                    onError={(event) => {
                        event.currentTarget.hidden = true;
                    }}
                />
            )}
        </span>
    );
}
