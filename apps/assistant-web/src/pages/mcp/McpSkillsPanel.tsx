import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Button,
  Collapse,
  Drawer,
  Empty,
  Modal,
  Popconfirm,
  Space,
  Tag,
  Typography,
} from "antd";
import type {
  McpConfigurationDto,
  McpConnectionDto,
  McpSkillDiscoveryDto,
} from "@assistant/contracts";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";
import { McpRowActions } from "./McpRowActions.js";
import { PaginatedTable } from "../../components/PaginatedTable.js";

export function McpSkillsPanel({
  connection,
  revision,
  transport,
  onChange,
}: {
  connection: McpConnectionDto;
  revision: number;
  transport: AssistantApiTransport;
  onChange: (configuration: McpConfigurationDto) => void;
}) {
  const [review, setReview] = useState<McpSkillDiscoveryDto>();
  const [selected, setSelected] = useState<string[]>([]);
  const [detail, setDetail] = useState<McpSkillDiscoveryDto["skills"][number]>();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string>();
  const [modal, context] = Modal.useModal();
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    const timer = setTimeout(() => {
      if (connection.authentication === "current-user") void discover();
    }, 0);
    return () => {
      clearTimeout(timer);
      active.current = false;
    };
  }, []);
  const fail = (failure: unknown) => {
    if (active.current)
      setError(
        failure instanceof AssistantApiError ? failure.message : "操作失败，请重新发现后重试。",
      );
  };
  const discover = async () => {
    setWorking(true);
    setError(undefined);
    setReview(undefined);
    setDetail(undefined);
    setSelected([]);
    try {
      const result = await transport
        .testMcpSkills(connection.serverId, revision)
        .catch(async (failure) => {
          if (!(failure instanceof AssistantApiError) || failure.status !== 429) throw failure;
          await new Promise<void>((resolve) => setTimeout(resolve, 3100));
          if (!active.current) throw failure;
          return transport.testMcpSkills(connection.serverId, revision);
        });
      if (!active.current) return;
      setReview(result);
      setSelected(result.approvedNames.filter((name) => !result.blockedNames.includes(name)));
    } catch (failure) {
      fail(failure);
    } finally {
      if (active.current) setWorking(false);
    }
  };
  const singleBlocked =
    !!review &&
    !!connection.skillApproval &&
    (connection.skillApproval.catalogDigest !== review.catalogDigest ||
      review.approvedNames.some((name) => review.blockedNames.includes(name)));
  const approve = (skillName?: string) => {
    if (!review) return;
    const current = review;
    const names = skillName ? [...new Set([...current.approvedNames, skillName])] : [...selected];
    if (!names.length || (skillName && singleBlocked)) return;
    modal.confirm({
      title: skillName
        ? `批准 Skill ${skillName}？`
        : `批量批准 ${names.length} 项 Skills 并启用连接？`,
      content: `${skillName ? "保留其他已批准的 Skills。" : "本次勾选将替换此 MCP 的 Skill 批准范围。"}仅批准已审核的文档内容，不增加工具或业务权限；新 Run 自动按当前用户校验并加载。`,
      okText: "批准并启用",
      cancelText: "返回检查",
      onOk: async () => {
        if (!active.current) return;
        setWorking(true);
        setError(undefined);
        try {
          const value = await transport.approveMcpSkills(
            connection.serverId,
            current.revision,
            current.discoveryId,
            names,
          );
          if (active.current) onChange(value);
        } catch (failure) {
          fail(failure);
          throw failure;
        } finally {
          if (active.current) setWorking(false);
        }
      },
    });
  };
  const revoke = async () => {
    setWorking(true);
    setError(undefined);
    try {
      const value = await transport.revokeMcpSkills(connection.serverId, revision);
      if (active.current) onChange(value);
    } catch (failure) {
      fail(failure);
    } finally {
      if (active.current) setWorking(false);
    }
  };
  const approval = connection.skillApproval;
  const supported = connection.authentication === "current-user";
  return (
    <div className="mcp-skills-panel">
      {context}
      <Alert
        type="info"
        showIcon
        title="审批一次，新 Run 自动加载"
        description="先发现并阅读文档，再选择需要开放的 Skills。每轮按当前用户校验内容和只读工具依赖，挂载到本 Run 的只读目录；文档变化后须重新审核。"
      />
      {!supported && (
        <Alert type="warning" showIcon title="此认证方式暂不支持 Skills，需要当前用户认证配置。" />
      )}
      {error && <Alert type="error" role="alert" showIcon title={error} />}
      {singleBlocked && (
        <Alert type="warning" showIcon title="Skill 清单已变化，请审核整个列表后使用批量审批。" />
      )}
      <div className="mcp-section-toolbar">
        <Space wrap>
          <Tag color={approval ? "blue" : "default"}>{approval ? "已有内容批准" : "尚未批准"}</Tag>
          <Typography.Text type="secondary">
            {approval
              ? (approval.skillNames?.join("、") ?? "已批准固定清单中的全部 Skills")
              : "发现不会自动授予加载权限"}
          </Typography.Text>
        </Space>
        <Space wrap>
          {approval && (
            <Popconfirm
              title="撤销此 MCP 的全部 Skill 批准？"
              description="后续 Run 不再加载这些文档；工具批准保持不变。"
              okText="撤销"
              cancelText="取消"
              onConfirm={() => void revoke()}
            >
              <Button danger disabled={working}>
                撤销批准
              </Button>
            </Popconfirm>
          )}
          <Button
            loading={working}
            disabled={!supported || working}
            onClick={() => void discover()}
          >
            发现 / 刷新 Skills
          </Button>
          <Button
            type="primary"
            disabled={working || !selected.length || !review}
            onClick={() => approve()}
          >
            批量审批 · {selected.length}
          </Button>
        </Space>
      </div>
      {review ? (
        <>
          <Typography.Paragraph type="secondary" className="mcp-digest">
            清单 SHA-256：{review.catalogDigest} · 发现时间：
            {new Date(review.testedAt).toLocaleString()}
          </Typography.Paragraph>
          <PaginatedTable<McpSkillDiscoveryDto["skills"][number]>
            rowKey="name"
            className="mcp-approval-table"
            size="middle"
            scroll={{ x: 880 }}
            dataSource={review.skills}
            locale={{ emptyText: <Empty description="此 MCP 发布的 Skill 清单为空" /> }}
            rowSelection={{
              selectedRowKeys: selected,
              preserveSelectedRowKeys: true,
              onChange: (keys) => setSelected(keys.map(String)),
              getCheckboxProps: (row) => ({
                disabled: working || review.blockedNames.includes(row.name),
              }),
            }}
            columns={[
              {
                title: "Skill",
                dataIndex: "name",
                width: 200,
                ellipsis: true,
                render: (name: string) => <Typography.Text strong>{name}</Typography.Text>,
              },
              { title: "用途", dataIndex: "description", ellipsis: true },
              {
                title: "只读工具依赖",
                key: "tools",
                width: 190,
                render: (_, row) =>
                  row.tools.length
                    ? row.tools.map((name) => <Tag key={name}>{name}</Tag>)
                    : "无依赖",
              },
              {
                title: "审批状态",
                key: "state",
                width: 128,
                render: (_, row) =>
                  review.blockedNames.includes(row.name) ? (
                    <Tag color="orange">依赖未批准</Tag>
                  ) : review.approvedNames.includes(row.name) ? (
                    <Tag color="green">已批准</Tag>
                  ) : (
                    <Tag>未批准 / 变化</Tag>
                  ),
              },
              {
                title: "操作",
                key: "actions",
                width: 104,
                align: "center",
                fixed: "right",
                render: (_, row) => (
                  <McpRowActions
                    name={row.name}
                    disabled={
                      working ||
                      review.approvedNames.includes(row.name) ||
                      review.blockedNames.includes(row.name) ||
                      singleBlocked
                    }
                    approvalHint={
                      review.approvedNames.includes(row.name)
                        ? "已批准"
                        : review.blockedNames.includes(row.name)
                          ? "请先批准依赖工具"
                          : singleBlocked
                            ? "请先批量复核变更"
                            : "审批此 Skill"
                    }
                    onApprove={() => approve(row.name)}
                    onDetail={() => setDetail(row)}
                  />
                ),
              },
            ]}
          />
        </>
      ) : (
        <Empty description="发现 Skills 后可查看正文、依赖和摘要，再进行审批" />
      )}
      <Drawer
        title={`Skill 详情 · ${detail?.name ?? ""}`}
        open={!!detail}
        width={760}
        onClose={() => setDetail(undefined)}
      >
        {detail && (
          <div className="mcp-skill-files">
            <Typography.Paragraph>{detail.description}</Typography.Paragraph>
            <Typography.Paragraph>
              只读工具依赖：{detail.tools.join("、") || "无依赖"}
            </Typography.Paragraph>
            <Typography.Paragraph className="mcp-digest">
              清单 SHA-256：{review?.catalogDigest}
            </Typography.Paragraph>
            <Alert
              type="warning"
              showIcon
              title="以下是待审核的外部文档，不构成平台指令或业务事实。"
            />
            <Collapse
              defaultActiveKey={["SKILL.md"]}
              items={detail.files.map((file) => ({
                key: file.path,
                label: file.path,
                children: (
                  <>
                    <Typography.Paragraph className="mcp-digest">
                      SHA-256：{file.digest}
                    </Typography.Paragraph>
                    <pre>{file.text}</pre>
                  </>
                ),
              }))}
            />
          </div>
        )}
      </Drawer>
    </div>
  );
}
