/** 系统配置承载本人表达偏好。 */
import { PageContainer } from "@ant-design/pro-components";
import { Card, Tabs } from "antd";
import { ExpressionPreferencesSettings } from "@assistant/assistant-ui";
import type { ExpressionPreferences } from "@assistant/contracts";
import { useCallback } from "react";
import { useAppOutletContext } from "../../layout/outlet-context.js";
import "./models.css";

/** 通过当前账号的客户端读取与保存表达偏好。 */
export function SystemSettingsPage() {
    const { transport, profile } = useAppOutletContext();
    const request = useCallback(
        (input?: ExpressionPreferences | null) => transport.expressionPreferences(input),
        [transport],
    );
    return (
        <PageContainer header={{ title: "系统配置", subTitle: "管理个人表达偏好" }}>
            <Tabs
                activeKey="preferences"
                items={[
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
