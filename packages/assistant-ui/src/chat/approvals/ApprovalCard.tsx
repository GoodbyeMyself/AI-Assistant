/**
 * 非 A2UI 的业务操作二次确认卡片。
 * 用户 approve/reject 后由 ChatWorkspace 调用 resumeRun，不在此组件内发请求。
 */

import { SafetyCertificateOutlined } from "@ant-design/icons";
import { Popover, Button, Space, Tag } from "antd";

import type { ApprovalRequest } from "../state/types.js";

/** 展示 interrupt 文案与确认/拒绝操作；过期后仅允许拒绝以关闭卡片。 */
export function ApprovalCard({
    approval,
    onDecision,
}: {
    approval: ApprovalRequest;
    onDecision: (approval: ApprovalRequest, decision: "approved" | "rejected") => void;
}) {
    // 仅 pending 且未过 expiresAt 时可点「确认并继续」；过期仍 pending 时用拒绝关闭。
    const expired =
        approval.status === "pending" &&
        approval.expiresAt !== undefined &&
        Date.parse(approval.expiresAt) <= Date.now();
    const actionable = approval.status === "pending";

    const statusLabel = expired
        ? "已过期"
        : approval.status === "approved"
          ? "已确认"
          : approval.status === "rejected"
            ? "已拒绝"
            : approval.status === "submitting"
              ? "正在提交"
              : "待确认";

    return (
        <section className="assistant-approval" aria-label="业务操作二次确认">
            <div className="assistant-approval-heading">
                <SafetyCertificateOutlined aria-hidden />
                <strong>
                    {approval.status === "approved"
                        ? "已提交确认"
                        : approval.status === "rejected"
                          ? "已拒绝此操作"
                          : "需要你的确认"}
                </strong>
                <Tag color={actionable ? "warning" : "default"}>{statusLabel}</Tag>
            </div>
            <p>{approval.message ?? "Agent 请求在继续执行前确认此业务操作。"}</p>
            <Popover content={"确认只对本次受控操作有效；服务端仍会重新校验身份、权限和业务对象。"}>
                <Button type="text" size="small" aria-label="查看说明">
                    ⓘ
                </Button>
            </Popover>
            {approval.expiresAt !== undefined ? (
                <small>有效期至：{new Date(approval.expiresAt).toLocaleString()}</small>
            ) : null}
            {actionable ? (
                <Space>
                    {!expired ? (
                        <Button
                            danger
                            type="primary"
                            onClick={() => onDecision(approval, "approved")}
                        >
                            确认并继续
                        </Button>
                    ) : null}
                    <Button onClick={() => onDecision(approval, "rejected")}>
                        {expired ? "关闭并拒绝" : "拒绝"}
                    </Button>
                </Space>
            ) : null}
        </section>
    );
}
