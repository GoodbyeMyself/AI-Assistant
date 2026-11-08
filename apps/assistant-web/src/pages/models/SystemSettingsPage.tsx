/** 系统配置统一承载模型配置与本人表达偏好。 */
import { PageContainer } from "@ant-design/pro-components";
import { Card, Tabs } from "antd";
import { ExpressionPreferencesSettings } from "@assistant/assistant-ui";
import type { ExpressionPreferences } from "@assistant/contracts";
import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { useAppOutletContext } from "../../layout/outlet-context.js";
import { ModelsPage } from "./ModelsPage.js";

/** 页签保留在 URL，刷新后恢复当前配置区域。 */
export function SystemSettingsPage() {
    const { transport, profile, isAdmin } = useAppOutletContext();
    const [params, setParams] = useSearchParams();
    const activeKey = params.get("tab") === "preferences" ? "preferences" : "models";
    const request = useCallback(
        (input?: ExpressionPreferences | null) => transport.expressionPreferences(input),
        [transport],
    );
    return (
        <PageContainer header={{ title: "系统配置", subTitle: "管理模型配置与个人表达偏好" }}>
            <Tabs
                activeKey={activeKey}
                onChange={(tab) => setParams({ tab }, { replace: true })}
                destroyOnHidden
                items={[
                    {
                        key: "models",
                        label: "模型配置",
                        children: (
                            <div className="system-settings-models">
                                <ModelsPage key={profile} transport={transport} isAdmin={isAdmin} />
                            </div>
                        ),
                    },
                    {
                        key: "preferences",
                        label: "表达偏好",
                        children: (
                            <Card style={{ maxWidth: 720 }}>
                                <ExpressionPreferencesSettings
                                    key={profile}
                                    inline
                                    request={request}
                                />
                            </Card>
                        ),
                    },
                ]}
            />
        </PageContainer>
    );
}
