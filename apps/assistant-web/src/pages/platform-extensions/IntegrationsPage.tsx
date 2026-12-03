/** 集成页承载模型供应商和按平台角色可见的工具或共享模型。 */
import { PageContainer } from "@ant-design/pro-components";
import { Tabs } from "antd";
import { useSearchParams } from "react-router-dom";
import { useAppOutletContext } from "../../layout/outlet-context.js";
import { ModelsPage } from "../models/ModelsPage.js";
import { PlatformExtensionsPanel } from "./PlatformExtensionsPage.js";
import { IntegrationPackagesPanel } from "./IntegrationPackagesPanel.js";

/** 根据角色恢复可访问的页签，默认进入模型供应商。 */
export function IntegrationsPage() {
    const { transport, profile, isAdmin } = useAppOutletContext();
    const [params, setParams] = useSearchParams();
    const secondary = isAdmin
        ? {
              key: "extensions",
              label: "工具",
              children: (
                  <div key={profile} className="integration-tools">
                      <h3>随部署提供的工具</h3>
                      <PlatformExtensionsPanel transport={transport} />
                      <IntegrationPackagesPanel transport={transport} kind="tool" />
                  </div>
              ),
          }
        : {
              key: "shared",
              label: "平台共享模型",
              children: (
                  <div className="integrations-models">
                      <ModelsPage key={profile} transport={transport} scope="shared" />
                  </div>
              ),
          };
    return (
        <PageContainer
            header={{
                title: "集成",
                subTitle: isAdmin
                    ? "管理模型供应商与查看平台工具"
                    : "管理个人模型与查看平台共享模型",
            }}
        >
            <Tabs
                activeKey={
                    isAdmin && params.get("tab") === "callbacks"
                        ? "callbacks"
                        : params.get("tab") === secondary.key
                          ? secondary.key
                          : "models"
                }
                onChange={(tab) => setParams(tab === "models" ? {} : { tab }, { replace: true })}
                destroyOnHidden
                items={[
                    {
                        key: "models",
                        label: "模型供应商",
                        children: (
                            <div className="integrations-models">
                                <ModelsPage
                                    key={profile}
                                    transport={transport}
                                    scope={isAdmin ? "platform" : "personal"}
                                />
                            </div>
                        ),
                    },
                    secondary,
                    ...(isAdmin
                        ? [
                              {
                                  key: "callbacks",
                                  label: "扩展",
                                  children: (
                                      <IntegrationPackagesPanel
                                          key={profile}
                                          transport={transport}
                                          kind="extension"
                                      />
                                  ),
                              },
                          ]
                        : []),
                ]}
            />
        </PageContainer>
    );
}
