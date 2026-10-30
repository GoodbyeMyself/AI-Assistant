import { PaginatedTable as Table } from "../../components/PaginatedTable.js";
import { TABLE_PAGINATION } from "../../config/pagination.js";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import { PlusOutlined, ReloadOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Drawer,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Tag,
  Typography,
} from "antd";
import { useEffect, useState } from "react";
import type {
  McpConfigurationDto,
  McpConnectionDto,
  McpConnectionInput,
  McpDiscoveryDto,
} from "@assistant/contracts";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";

const transportKeys = new WeakMap<AssistantApiTransport, number>();
let nextTransportKey = 0;
const riskLabels = { read: "查询", write: "新增 / 编辑", destructive: "删除 / 破坏性操作" };
function riskTag(risk: keyof typeof riskLabels) {
  return (
    <Tag color={risk === "read" ? "blue" : risk === "write" ? "orange" : "red"}>
      {riskLabels[risk]}
    </Tag>
  );
}
function connectionStatus(status: string) {
  const labels: Record<string, string> = {
    ready: "最近连接正常",
    unavailable: "连接不可用",
    disabled: "已停用",
    disconnected: "尚未连接",
    invalid: "配置异常",
  };
  return (
    <Tag
      color={
        status === "ready"
          ? "green"
          : status === "unavailable" || status === "invalid"
            ? "red"
            : "default"
      }
    >
      {labels[status] ?? "未知状态"}
    </Tag>
  );
}
const errorMessage = (error: unknown) =>
  error instanceof AssistantApiError ? error.message : "操作失败，请稍后重试。";

/** Remount on identity/transport changes so old privileged results and dialogs disappear immediately. */
export function McpPage({
  transport,
  isAdmin,
}: {
  transport: AssistantApiTransport;
  isAdmin: boolean;
}) {
  if (!transportKeys.has(transport)) transportKeys.set(transport, ++nextTransportKey);
  return (
    <PageContainer
      header={{
        title: "MCP 管理",
        subTitle: "配置连接、测试服务并审批工具。配置动态生效，无需重新部署平台。",
      }}
    >
      {!isAdmin ? (
        <Alert type="info" showIcon title="需要平台管理员权限" />
      ) : (
        <McpManager key={transportKeys.get(transport)} transport={transport} />
      )}
    </PageContainer>
  );
}

function McpManager({ transport }: { transport: AssistantApiTransport }) {
  const [configuration, setConfiguration] = useState<McpConfigurationDto>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [working, setWorking] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [editor, setEditor] = useState<{ row?: McpConnectionDto }>();
  const [review, setReview] = useState<{ connection: McpConnectionDto; result: McpDiscoveryDto }>();
  const [selected, setSelected] = useState<string[]>([]);
  const [form] = Form.useForm<Omit<McpConnectionInput, "revision">>();
  const [modal, modalContext] = Modal.useModal();
  useEffect(() => {
    let disposed = false;
    transport
      .getMcpConfiguration()
      .then((value) => {
        if (!disposed) {
          setConfiguration(value);
          setError(undefined);
        }
      })
      .catch((failure) => {
        if (!disposed) setError(errorMessage(failure));
      });
    return () => {
      disposed = true;
    };
  }, [transport, revision]);

  const update = async (
    key: string,
    operation: () => Promise<McpConfigurationDto>,
    message: string,
  ) => {
    setWorking(key);
    setError(undefined);
    setNotice(undefined);
    try {
      const value = await operation();
      setConfiguration(value);
      setNotice(message);
      return true;
    } catch (failure) {
      setError(errorMessage(failure));
      return false;
    } finally {
      setWorking(undefined);
    }
  };
  const edit = (row?: McpConnectionDto) => {
    form.resetFields();
    form.setFieldsValue(
      row
        ? {
            serverId: row.serverId,
            name: row.name,
            endpoint: row.endpoint,
            authProfileId: row.authProfileId,
          }
        : { authProfileId: "public" },
    );
    setError(undefined);
    setEditor(row ? { row } : {});
  };
  const test = async (row: McpConnectionDto) => {
    if (!configuration) return;
    setWorking(`test:${row.serverId}`);
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await transport.testMcpConnection(row.serverId, configuration.revision);
      setSelected(result.tools.filter((t) => t.approved).map((t) => t.toolName));
      setReview({ connection: row, result });
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setWorking(undefined);
    }
  };
  const approve = () => {
    if (!review || selected.length === 0) return;
    const current = review;
    const names = [...selected];
    const writeCount = current.result.tools.filter(
      (t) => names.includes(t.toolName) && t.riskLevel !== "read",
    ).length;
    modal.confirm({
      title: "批准所选工具并启用连接？",
      content: `将批准 ${names.length} 个工具，其中 ${writeCount} 个具有写入能力。业务写入仍须用户二次确认，原业务权限继续生效。`,
      okText: "批准并启用",
      cancelText: "返回检查",
      onOk: async () => {
        const ok = await update(
          "approval",
          () =>
            transport.approveMcpTools(
              current.connection.serverId,
              current.result.revision,
              current.result.discoveryId,
              names,
            ),
          "工具已批准，连接已启用。新请求将使用当前配置。",
        );
        if (ok) setReview(undefined);
        else throw new Error("Approval was not committed.");
      },
    });
  };
  const tools =
    configuration?.connections.flatMap((connection) =>
      connection.approvals.map((tool) => ({
        ...tool,
        serverId: connection.serverId,
        enabled: connection.enabled,
      })),
    ) ?? [];
  return (
    <main id="main-content" className="assistant-web-runtime-sections">
      {modalContext}
      {error && !editor && (
        <Alert
          role="alert"
          showIcon
          type="error"
          title={error}
          action={<Button onClick={() => setRevision((n) => n + 1)}>刷新配置</Button>}
        />
      )}
      {notice && (
        <Alert
          role="status"
          showIcon
          type="success"
          title={notice}
          closable
          onClose={() => setNotice(undefined)}
        />
      )}
      {configuration?.persistence === "memory" && (
        <Alert
          type="warning"
          showIcon
          title="当前为临时开发存储，重启后不保留修改。生产部署请配置平台数据库。"
        />
      )}
      <ProCard
        title="MCP 连接"
        extra={
          <Space wrap>
            <Button
              icon={<ReloadOutlined />}
              disabled={!!working}
              onClick={() => setRevision((n) => n + 1)}
            >
              刷新
            </Button>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              disabled={!configuration || !!working}
              onClick={() => edit()}
            >
              新增连接
            </Button>
          </Space>
        }
      >
        <Typography.Paragraph type="secondary">
          先保存连接，再测试并选择允许使用的工具。接入状态是最近一次运行观察结果，测试连接不会执行任何业务操作。
        </Typography.Paragraph>
        <Table<McpConnectionDto>
          rowKey="serverId"
          loading={!configuration && !error}
          dataSource={configuration?.connections ?? []}
          pagination={TABLE_PAGINATION}
          scroll={{ x: 1100 }}
          locale={{ emptyText: <Empty description="尚未配置 MCP，新增连接以接入业务能力" /> }}
          columns={[
            {
              title: "连接",
              key: "connection",
              render: (_, row) => (
                <div>
                  <Typography.Text strong>{row.name}</Typography.Text>
                  <div>
                    <Typography.Text type="secondary">{row.serverId}</Typography.Text>
                  </div>
                  <div style={{ maxWidth: 360, overflowWrap: "anywhere" }}>{row.endpoint}</div>
                </div>
              ),
            },
            {
              title: "认证方式",
              dataIndex: "authentication",
              render: (value: string) =>
                ({
                  "current-user": "当前用户",
                  bearer: "服务凭证",
                  none: "公开服务",
                  "local-delegation": "本地委托",
                })[value] ?? value,
            },
            {
              title: "启用状态",
              dataIndex: "enabled",
              render: (value: boolean) => (
                <Tag color={value ? "blue" : "default"}>{value ? "已启用" : "已停用"}</Tag>
              ),
            },
            { title: "接入状态", dataIndex: "status", render: connectionStatus },
            { title: "批准工具", key: "tools", render: (_, row) => row.approvals.length },
            {
              title: "操作",
              key: "actions",
              render: (_, row) => (
                <Space wrap>
                  <Button
                    size="small"
                    aria-label={`编辑 ${row.serverId}`}
                    disabled={!!working}
                    onClick={() => edit(row)}
                  >
                    编辑
                  </Button>
                  <Button
                    size="small"
                    aria-label={`测试连接与工具审批 ${row.serverId}`}
                    loading={working === `test:${row.serverId}`}
                    disabled={!!working}
                    onClick={() => void test(row)}
                  >
                    测试 / 工具审批
                  </Button>
                  <Popconfirm
                    title={row.enabled ? "停用此连接？" : "启用此连接？"}
                    description="新请求将使用变更后的工具配置，旧审批可能需要重新发起。"
                    okText="确定"
                    cancelText="取消"
                    onConfirm={() => {
                      if (configuration)
                        void update(
                          `state:${row.serverId}`,
                          () =>
                            transport.setMcpConnectionEnabled(
                              row.serverId,
                              configuration.revision,
                              !row.enabled,
                            ),
                          row.enabled ? "连接已停用。" : "连接已启用。",
                        );
                    }}
                  >
                    <Button
                      size="small"
                      disabled={!!working || (!row.enabled && row.approvals.length === 0)}
                    >
                      {row.enabled ? "停用" : "启用"}
                    </Button>
                  </Popconfirm>
                  <Popconfirm
                    title="移除此 MCP 连接？"
                    description="仅移除平台接入配置，不删除 MCP 服务或业务数据。可通过新增连接重新接入。"
                    okText="移除"
                    cancelText="取消"
                    onConfirm={() => {
                      if (configuration)
                        void update(
                          `remove:${row.serverId}`,
                          () => transport.removeMcpConnection(row.serverId, configuration.revision),
                          "连接已移除，业务数据未改变。",
                        );
                    }}
                  >
                    <Button size="small" danger disabled={!!working}>
                      移除
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </ProCard>
      <ProCard title={`已批准工具 · ${tools.length}`}>
        <Table
          dataSource={tools}
          rowKey={(row) => `${row.serverId}:${row.toolName}`}
          pagination={TABLE_PAGINATION}
          scroll={{ x: 700 }}
          columns={[
            { title: "工具名称", dataIndex: "toolName" },
            { title: "MCP Server", dataIndex: "serverId" },
            { title: "操作风险", dataIndex: "riskLevel", render: riskTag },
            {
              title: "连接状态",
              dataIndex: "enabled",
              render: (enabled: boolean) => (enabled ? "已启用" : "已停用"),
            },
          ]}
        />
      </ProCard>
      <Modal
        title={editor?.row ? "编辑 MCP 连接" : "新增 MCP 连接"}
        open={!!editor}
        onCancel={() => {
          if (!working) setEditor(undefined);
        }}
        okText="保存连接"
        cancelText="取消"
        confirmLoading={working === "save"}
        onOk={() => form.submit()}
      >
        {error && (
          <Alert role="alert" type="error" showIcon title={error} style={{ marginBottom: 16 }} />
        )}
        <Form
          form={form}
          layout="vertical"
          onFinish={(values) => {
            if (!configuration) return;
            void update(
              "save",
              () =>
                transport.saveMcpConnection(
                  { ...values, revision: configuration.revision },
                  !!editor?.row,
                ),
              "连接已保存。新增或更换目标后，请测试并审批工具。",
            ).then((ok) => {
              if (ok) setEditor(undefined);
            });
          }}
        >
          <Form.Item
            name="serverId"
            label="连接标识"
            rules={[
              { required: true },
              {
                pattern: /^[a-z0-9][a-z0-9._-]{1,63}$/,
                message: "使用 2–64 位小写字母、数字、点、下划线或连字符",
              },
            ]}
          >
            <Input disabled={!!editor?.row} placeholder="例如 business-mcp" maxLength={64} />
          </Form.Item>
          <Form.Item name="name" label="连接名称" rules={[{ required: true, whitespace: true }]}>
            <Input placeholder="填写便于识别的名称" maxLength={100} />
          </Form.Item>
          <Form.Item
            name="endpoint"
            label="MCP 服务地址"
            rules={[{ required: true }, { type: "url", message: "请输入完整服务地址" }]}
          >
            <Input placeholder="https://mcp.example.com/mcp" maxLength={2000} />
          </Form.Item>
          <Form.Item
            name="authProfileId"
            label="认证配置"
            rules={[{ required: true }]}
            extra="凭证只在服务端使用。私有服务请选择已批准且与地址匹配的认证配置。"
          >
            <Select
              options={
                configuration?.authProfiles.map((profile) => ({
                  value: profile.id,
                  label: `${profile.label} · ${profile.origin}`,
                })) ?? []
              }
            />
          </Form.Item>
          <Alert
            type="info"
            showIcon
            title="新连接不会自动启用"
            description="保存后测试连接，检查工具及风险，再批准需要开放的工具。更换服务地址或认证配置会清空原工具批准并停用连接。"
          />
        </Form>
      </Modal>
      <Drawer
        title={`工具审批 · ${review?.connection.name ?? ""}`}
        open={!!review}
        width={960}
        onClose={() => {
          if (!working) setReview(undefined);
        }}
        extra={
          <Button
            type="primary"
            disabled={selected.length === 0 || !!working}
            loading={working === "approval"}
            onClick={approve}
          >
            批准所选并启用
          </Button>
        }
      >
        {review && (
          <>
            <Alert
              type="success"
              showIcon
              title={`连接测试通过，发现 ${review.result.tools.length} 个工具`}
              description="仅已批准且摘要匹配的工具会预先选中。新增工具需要你明确选择；测试不会执行任何业务操作。"
              style={{ marginBottom: 16 }}
            />
            <Typography.Paragraph type="secondary">
              {review.connection.endpoint} · 测试时间：
              {new Date(review.result.testedAt).toLocaleString()} · 已选 {selected.length} 项
            </Typography.Paragraph>
            {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 16 }} />}
            <Table<McpDiscoveryDto["tools"][number]>
              rowKey="toolName"
              dataSource={review.result.tools}
              pagination={TABLE_PAGINATION}
              rowSelection={{
                selectedRowKeys: selected,
                onChange: (keys) => setSelected(keys.map(String)),
              }}
              scroll={{ x: 650 }}
              expandable={{
                expandedRowRender: (row) => (
                  <div>
                    <p style={{ overflowWrap: "anywhere" }}>Schema SHA-256：{row.schemaDigest}</p>
                    <details>
                      <summary>输入 Schema</summary>
                      <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                        {JSON.stringify(row.inputSchema, null, 2)}
                      </pre>
                    </details>
                    <details>
                      <summary>输出 Schema</summary>
                      <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                        {JSON.stringify(row.outputSchema, null, 2)}
                      </pre>
                    </details>
                  </div>
                ),
              }}
              columns={[
                { title: "工具", dataIndex: "toolName" },
                { title: "说明", dataIndex: "description", width: 280 },
                { title: "操作风险", dataIndex: "riskLevel", render: riskTag },
                {
                  title: "当前批准",
                  dataIndex: "approved",
                  render: (approved: boolean) =>
                    approved ? <Tag color="green">摘要匹配</Tag> : <Tag>未批准 / 已变化</Tag>,
                },
              ]}
            />
          </>
        )}
      </Drawer>
    </main>
  );
}
