/** 安全Explanation模块，负责 pages/security 下的实现。 */

import { Collapse, Space, Typography } from "antd";

/** 渲染安全Explanation组件。 */
export function SecurityExplanation() {
    return (
        <Collapse
            ghost
            className="security-explanation"
            items={[
                {
                    key: "explanation",
                    label: "了解额度计量与规则生效方式",
                    children: (
                        <Space vertical size="small">
                            <Typography.Text type="secondary">
                                安全占额 = 实际 Token + 在途预留 +
                                未知用量的保守占额，与供应商账单可能不同；这是消耗保护，不是精确金额封顶。
                            </Typography.Text>
                            <Typography.Text type="secondary">
                                单次运行限制与部署策略取较严格值。暂停和每日额度会影响后续模型调用，已发给供应商的请求可能已经产生费用。
                            </Typography.Text>
                            <Typography.Text type="secondary">
                                入口代理、供应商侧额度与密钥保密仍需部署管理员配置。
                            </Typography.Text>
                        </Space>
                    ),
                },
            ]}
        />
    );
}
