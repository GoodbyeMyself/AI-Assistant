import { RefreshButton } from "../../components/RefreshButton.js";
import { ListPagination } from "../../components/ListPagination.js";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import { Alert, Button, Empty, Input, Select, Space, Table, Tag, Typography } from "antd";
import { useEffect, useState } from "react";
import {
  AssistantApiError,
  type AssistantApiTransport,
  type ProtectionAuditRecord,
} from "@assistant/assistant-transport";
import "./protection-audit.css";

export function ProtectionAuditPage({
  transport,
  isAdmin,
}: {
  transport: AssistantApiTransport;
  isAdmin: boolean;
}) {
  return (
    <PageContainer header={{ title: "脱敏审计", subTitle: "查看业务 MCP 的数据保护处理记录" }}>
      {isAdmin ? (
        <AuditRecords transport={transport} />
      ) : (
        <Alert type="info" showIcon title="需要平台管理员权限" />
      )}
    </PageContainer>
  );
}

function AuditRecords({ transport }: { transport: AssistantApiTransport }) {
  const [toolInput, setToolInput] = useState("");
  const [tool, setTool] = useState("");
  const [status, setStatus] = useState<"processed" | "blocked" | undefined>();
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [version, setVersion] = useState(0);
  const [rows, setRows] = useState<ProtectionAuditRecord[]>([]);
  const [next, setNext] = useState<string>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const before = cursors.at(-1);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    void transport
      .getProtectionAudit({
        limit: 10,
        ...(tool ? { tool } : {}),
        ...(status ? { status } : {}),
        ...(before ? { before } : {}),
      })
      .then((result) => {
        if (active) {
          setRows(result.items);
          setNext(result.nextCursor);
        }
      })
      .catch((reason: unknown) => {
        if (active) {
          setRows([]);
          setNext(undefined);
          setError(reason instanceof AssistantApiError ? reason.message : "审计记录加载失败。");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [transport, tool, status, before, version]);
  return (
    <main id="main-content" className="protection-audit-page">
      <Alert
        className="protection-audit-notice"
        type="info"
        showIcon
        title={
          <span className="protection-audit-notice-text">
            <strong>记录说明</strong>
            <span>
              记录反映 MCP
              的脱敏处理，不代表业务操作最终成功；数量仅统计配置字段规则。历史文件不在此页面展示。
            </span>
          </span>
        }
      />
      <ProCard className="protection-audit-card">
        <div className="protection-audit-header">
          <div>
            <Typography.Title level={4}>处理记录</Typography.Title>
            <Typography.Text type="secondary">仅展示当前租户的安全摘要</Typography.Text>
          </div>
          <RefreshButton
            label="刷新处理记录"
            onClick={() => setVersion((value) => value + 1)}
            loading={loading}
          />
        </div>
        <Space wrap className="protection-audit-filters">
          <Input
            aria-label="工具名称"
            placeholder="工具名称，例如 get_data_source"
            value={toolInput}
            onChange={(event) => setToolInput(event.target.value)}
            onPressEnter={() => {
              setCursors([undefined]);
              setTool(toolInput.trim());
            }}
          />
          <Select
            aria-label="处理状态"
            placeholder="全部状态"
            allowClear
            value={status}
            options={[
              { value: "processed", label: "处理完成" },
              { value: "blocked", label: "已阻止" },
            ]}
            onChange={(value: "processed" | "blocked" | undefined) => {
              setCursors([undefined]);
              setStatus(value);
            }}
          />
          <Button
            type="primary"
            onClick={() => {
              setCursors([undefined]);
              setTool(toolInput.trim());
            }}
          >
            查询
          </Button>
        </Space>
        {error ? <Alert type="error" showIcon title={error} /> : null}
        <Table<ProtectionAuditRecord>
          rowKey="id"
          dataSource={rows}
          loading={loading}
          pagination={false}
          scroll={{ x: 850 }}
          locale={{ emptyText: <Empty description="暂无记录" /> }}
          columns={[
            {
              title: "处理时间",
              dataIndex: "timestamp",
              render: (value: string) => new Date(value).toLocaleString("zh-CN", { hour12: false }),
            },
            {
              title: "工具",
              dataIndex: "tool",
              render: (value: string) => <Typography.Text code>{value}</Typography.Text>,
            },
            {
              title: "处理状态",
              dataIndex: "status",
              render: (value: ProtectionAuditRecord["status"]) => (
                <Tag color={value === "processed" ? "green" : "red"}>
                  {value === "processed" ? "处理完成" : "已阻止"}
                </Tag>
              ),
            },
            { title: "遮盖", dataIndex: "masked" },
            { title: "移除", dataIndex: "removed" },
            {
              title: "策略摘要",
              dataIndex: "policyDigest",
              render: (value: string) => (
                <Typography.Text copyable={{ text: value }}>{value.slice(0, 12)}…</Typography.Text>
              ),
            },
            {
              title: "操作者引用",
              dataIndex: "actorRef",
              render: (value: string) => (
                <Typography.Text copyable={{ text: value }}>{value.slice(0, 12)}…</Typography.Text>
              ),
            },
          ]}
        />
        <ListPagination
          page={cursors.length}
          hasNext={!!next}
          loading={loading}
          onChange={(page) =>
            setCursors((value) => (page <= value.length ? value.slice(0, page) : [...value, next]))
          }
        />
      </ProCard>
    </main>
  );
}
