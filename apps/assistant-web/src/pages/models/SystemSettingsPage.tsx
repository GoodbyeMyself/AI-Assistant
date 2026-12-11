/** 系统配置承载本人表达偏好。 */
import { PageContainer } from "@ant-design/pro-components";
import { Card, Tabs } from "antd";
import { useNavigate } from "react-router-dom";
import { ExpressionPreferencesSettings, MemorySettingsPanel } from "@assistant/assistant-ui";
import type { ExpressionPreferences } from "@assistant/contracts";
import { useCallback } from "react";
import { useAppOutletContext } from "../../layout/outlet-context.js";
import "./models.css";

/** 通过当前账号的客户端读取与保存表达偏好。 */
export function SystemSettingsPage() {
    const navigate = useNavigate();
    const { transport, profile } = useAppOutletContext();
    const request = useCallback(
        (input?: ExpressionPreferences | null) => transport.expressionPreferences(input),
        [transport],
    );
    return (
        <PageContainer header={{ title: "系统配置", subTitle: "管理个人表达偏好" }}>
            <Tabs
                defaultActiveKey="preferences"
                items={[
                    {
                        key: "memory",
                        label: "我的记忆",
                        children: (
                            <Card>
                                <MemorySettingsPanel
                                    key={profile}
                                    client={transport.memory}
                                    onOpen={(id) =>
                                        void navigate(
                                            `/assistant?session=${encodeURIComponent(id)}`,
                                        )
                                    }
                                />
                            </Card>
                        ),
                    },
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
