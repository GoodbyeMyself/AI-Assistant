import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import {
  Alert,
  Button,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Segmented,
  Space,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import { accountRequest } from "../accounts/api.js";
import { RefreshButton } from "../../components/RefreshButton.js";
import { McpProviderModal } from "./McpProviderModal.js";
import "./mcp-accounts.css";

export interface MyMcpConnection {
  serverId: string;
  name: string;
  enabled: boolean;
  authentication: string;
  canBind: boolean;
  loginUrl?: string;
  status: "disabled" | "service" | "bound" | "expired" | "unbound" | "removed";
  accountName?: string;
  expiresAt?: string;
  hasBinding: boolean;
}
const labels = {
  disabled: "连接已停用",
  service: "服务授权",
  bound: "已绑定",
  expired: "需重新绑定",
  unbound: "未绑定",
  removed: "连接已移除",
};
export function MyMcpConnectionsPage({ isAdmin }: { isAdmin: boolean }) {
  const [rows, setRows] = useState<MyMcpConnection[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [selected, setSelected] = useState<MyMcpConnection>();
  const [provider, setProvider] = useState<MyMcpConnection>();
  const [mode, setMode] = useState<"session" | "token">("session");
  const [form] = Form.useForm<{ token?: string }>();
  const load = useCallback(async () => {
    setBusy(true);
    setError(undefined);
    try {
      setRows((await accountRequest<{ items: MyMcpConnection[] }>("mcp-connections")).items);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "连接列表加载失败。");
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <PageContainer
      header={{
        title: "我的 MCP 连接",
        subTitle: "分别绑定业务账号，授权仅供你在对应连接中使用",
        extra: isAdmin ? <Link to="/mcp">管理 MCP 服务</Link> : undefined,
      }}
    >
      {error && <Alert type="error" showIcon title={error} />}
      <ProCard
        title="业务账号与服务"
        extra={
          <RefreshButton label="刷新我的 MCP 连接" loading={busy} onClick={() => void load()} />
        }
      >
        {!rows.length ? (
          <Empty description="暂无管理员配置的 MCP 连接" />
        ) : (
          <div className="mcp-accounts-list">
            {rows.map((row) => (
              <section className="mcp-account-row" key={row.serverId} aria-label={row.name}>
                <div className="mcp-account-copy">
                  <Space wrap size={8}>
                    <Typography.Text strong>{row.name}</Typography.Text>
                    <Tag
                      color={
                        row.status === "bound" || row.status === "service"
                          ? "blue"
                          : row.status === "expired"
                            ? "orange"
                            : "default"
                      }
                    >
                      {labels[row.status]}
                    </Tag>
                  </Space>
                  <Typography.Text type="secondary">
                    {row.accountName
                      ? `业务账号：${row.accountName}`
                      : row.status === "service"
                        ? "使用管理员批准的服务凭证，无需绑定个人账号。"
                        : !row.canBind &&
                            row.authentication === "current-user" &&
                            row.status !== "removed"
                          ? "管理员尚未配置此连接的业务认证方式。"
                          : "业务权限由对应系统校验，平台登录不会自动授予业务权限。"}
                  </Typography.Text>
                  {row.expiresAt && (
                    <Typography.Text type="secondary">
                      平台授权保留至{" "}
                      {new Date(row.expiresAt).toLocaleString("zh-CN", { hour12: false })}
                      ；业务登录过期后需重新绑定。
                    </Typography.Text>
                  )}
                </div>
                <Space wrap className="mcp-account-actions">
                  {isAdmin && row.authentication === "current-user" && row.status !== "removed" && (
                    <Button size="small" disabled={busy} onClick={() => setProvider(row)}>
                      业务认证设置
                    </Button>
                  )}
                  {row.loginUrl && (
                    <Button
                      size="small"
                      href={row.loginUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      登录业务系统
                    </Button>
                  )}
                  {row.authentication === "current-user" && row.status !== "removed" && (
                    <Tooltip
                      title={!row.canBind ? "请联系管理员配置业务身份验证方式。" : undefined}
                    >
                      <span>
                        <Button
                          size="small"
                          type={row.status === "bound" ? "default" : "primary"}
                          disabled={busy || !row.enabled || !row.canBind}
                          onClick={() => {
                            setError(undefined);
                            setSelected(row);
                            setMode("session");
                            form.resetFields();
                          }}
                        >
                          {row.status === "bound" ? "更换账号" : "绑定账号"}
                        </Button>
                      </span>
                    </Tooltip>
                  )}
                  {row.hasBinding && (
                    <Popconfirm
                      title="断开后将阻止后续工具调用，已发出的业务请求无法撤回。"
                      onConfirm={() => {
                        void (async () => {
                          setBusy(true);
                          setError(undefined);
                          try {
                            await accountRequest(`mcp-connections/${row.serverId}`, {
                              method: "DELETE",
                            });
                            await load();
                          } catch (reason) {
                            setError(reason instanceof Error ? reason.message : "断开失败。");
                          } finally {
                            setBusy(false);
                          }
                        })();
                      }}
                    >
                      <Button size="small" danger disabled={busy}>
                        断开
                      </Button>
                    </Popconfirm>
                  )}
                </Space>
              </section>
            ))}
          </div>
        )}
      </ProCard>
      <Modal
        title={`绑定业务账号 · ${selected?.name ?? ""}`}
        open={Boolean(selected)}
        confirmLoading={busy}
        onOk={() => form.submit()}
        onCancel={() => {
          if (!busy) {
            setSelected(undefined);
            form.resetFields();
          }
        }}
        destroyOnHidden
      >
        <Typography.Paragraph type="secondary">
          请先登录对应业务系统。此授权仅绑定当前 MCP，不会将其他系统账号或平台管理员权限带入。
        </Typography.Paragraph>
        {error && <Alert type="error" showIcon title={error} />}
        <Segmented
          block
          value={mode}
          onChange={(value) => setMode(value as "session" | "token")}
          options={[
            { value: "session", label: "使用业务登录态" },
            { value: "token", label: "访问令牌" },
          ]}
        />
        <Form
          form={form}
          layout="vertical"
          preserve={false}
          onFinish={(values) => {
            if (!selected) return;
            setBusy(true);
            setError(undefined);
            const payload = mode === "session" ? { mode } : { mode, token: values.token };
            void accountRequest(`mcp-connections/${selected.serverId}`, {
              method: "POST",
              body: JSON.stringify(payload),
            })
              .then(async () => {
                form.resetFields();
                setSelected(undefined);
                await load();
              })
              .catch((reason: unknown) => {
                setError(reason instanceof Error ? reason.message : "绑定失败。");
                form.setFieldValue("token", "");
              })
              .finally(() => setBusy(false));
          }}
        >
          {mode === "session" ? (
            <Typography.Paragraph className="mcp-binding-note" type="secondary">
              适用于当前站点可使用的业务登录态。若业务系统位于其他域名或绑定失败，请切换到访问令牌；平台不会读取其他网站的
              Cookie。
            </Typography.Paragraph>
          ) : (
            <Form.Item
              name="token"
              label="业务访问令牌"
              extra="填写该业务系统签发的访问令牌，不是账号密码，也不是平台登录凭证。令牌加密保存在服务端，不回显。"
              rules={[{ required: true, message: "请输入业务访问令牌" }]}
            >
              <Input.Password autoComplete="off" maxLength={8192} />
            </Form.Item>
          )}
        </Form>
      </Modal>
      <McpProviderModal
        connection={provider}
        onClose={() => setProvider(undefined)}
        onSaved={() => {
          setProvider(undefined);
          void load();
        }}
      />
    </PageContainer>
  );
}
