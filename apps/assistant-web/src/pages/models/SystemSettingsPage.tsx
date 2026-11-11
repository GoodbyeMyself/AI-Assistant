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
    // 模型范围与表达偏好由同一层导航持有；旧 models 链接进入默认区域。
    const requestedTab = params.get("tab");
    const activeKey =
        requestedTab === "preferences"
            ? "preferences"
            : !isAdmin && requestedTab === "shared"
              ? "shared"
              : isAdmin
                ? "models"
                : "personal";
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
                        key: isAdmin ? "models" : "personal",
                        label: isAdmin ? "模型配置" : "我的模型",
                        children: (
                            <div className="system-settings-models">
                                <ModelsPage
                                    key={profile}
                                    transport={transport}
                                    scope={isAdmin ? "platform" : "personal"}
                                />
                            </div>
                        ),
                    },
                    ...(!isAdmin
                        ? [
                              {
                                  key: "shared",
                                  label: "平台共享模型",
                                  children: (
                                      <div className="system-settings-models">
                                          <ModelsPage
                                              key={profile}
                                              transport={transport}
                                              scope="shared"
                                          />
                                      </div>
                                  ),
                              },
                          ]
                        : []),
                    {
                        key: "preferences",
                        label: "表达偏好",
                        children: (
                            <Card className="system-settings-preferences">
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
