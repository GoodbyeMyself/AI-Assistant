import { useEffect, useState } from "react";
import { PageContainer, ProCard } from "@ant-design/pro-components";
import {
  Alert,
  Button,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Select,
  Space,
  Switch,
  Tag,
  Typography,
} from "antd";
import { AssistantApiError, type AssistantApiTransport } from "@assistant/assistant-transport";
import {
  securityPolicySchema,
  type SecurityConfiguration,
  type SecurityPolicy,
  type SecurityStatus,
} from "@assistant/contracts";

const fields: { name: keyof SecurityPolicy; label: string; min: number; max: number }[] = [
  { name: "runsPerMinute", label: "每用户每分钟运行次数", min: 1, max: 60 },
  { name: "userConcurrency", label: "每用户并发运行数（跨会话）", min: 1, max: 5 },
  { name: "platformConcurrency", label: "平台并发运行数", min: 1, max: 50 },
  { name: "userDailyTokens", label: "每用户默认每日安全额度", min: 1000, max: 100000000 },
  { name: "tenantDailyTokens", label: "每租户每日安全额度", min: 1000, max: 1000000000 },
  { name: "platformDailyTokens", label: "平台每日安全额度", min: 1000, max: 10000000000 },
  { name: "maxInputBytes", label: "每次模型输入大小上限（UTF-8 字节）", min: 4096, max: 1048576 },
  { name: "maxOutputTokens", label: "每次模型最大输出 Token", min: 128, max: 32768 },
  {
    name: "maxModelCallsPerRun",
    label: "每轮模型调用次数上限（含摘要与子智能体）",
    min: 1,
    max: 20,
  },
  { name: "maxToolCallsPerRun", label: "每轮工具调用次数上限", min: 1, max: 50 },
  { name: "runTimeoutMs", label: "每轮最长运行时间（毫秒）", min: 5000, max: 300000 },
  {
    name: "rejectionAlertThreshold",
    label: "当前用户请求拦截告警次数（本进程累计）",
    min: 1,
    max: 10000,
  },
  { name: "alertPercent", label: "额度告警阈值（%）", min: 1, max: 100 },
];
const message = (error: unknown) =>
  error instanceof AssistantApiError ? error.message : "操作失败，请刷新后重试。";

const owners = new WeakMap<AssistantApiTransport, number>();
let nextOwner = 0;

export function SecurityPage(props: { transport: AssistantApiTransport; isAdmin: boolean }) {
  if (!owners.has(props.transport)) owners.set(props.transport, ++nextOwner);
  return <SecurityManager key={`${owners.get(props.transport)}:${props.isAdmin}`} {...props} />;
}

function SecurityManager({
  transport,
  isAdmin,
}: {
  transport: AssistantApiTransport;
  isAdmin: boolean;
}) {
  const [configuration, setConfiguration] = useState<SecurityConfiguration>();
  const [status, setStatus] = useState<SecurityStatus>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm<SecurityPolicy>();
  useEffect(() => {
    let disposed = false;
    const load = async () => {
      try {
        const [current, config] = await Promise.all([
          transport.getSecurityStatus(),
          isAdmin ? transport.getSecurityConfiguration() : Promise.resolve(undefined),
        ]);
        if (disposed) return;
        setStatus(current);
        setConfiguration(config);
        if (config) form.setFieldsValue(config.policy);
      } catch (e) {
        if (!disposed) setError(message(e));
      }
    };
    void load();
    return () => {
      disposed = true;
    };
  }, [transport, isAdmin, form]);
  const refresh = async () => {
    setBusy(true);
    setError(undefined);
    try {
      setStatus(await transport.getSecurityStatus());
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (!configuration) return;
    const values = await form.validateFields();
    const parsed = securityPolicySchema.safeParse(values);
    if (!parsed.success) {
      setError("请检查配置范围、用户重复项及并发设置。");
      return;
    }
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const saved = await transport.saveSecurityConfiguration({
        revision: configuration.revision,
        policy: parsed.data,
      });
      setConfiguration(saved);
      form.setFieldsValue(saved.policy);
      setStatus(await transport.getSecurityStatus());
      setNotice("安全配置已保存。新运行使用最新单次限制，暂停和每日额度影响后续模型调用。");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const reload = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const config = await transport.getSecurityConfiguration();
      setConfiguration(config);
      form.resetFields();
      form.setFieldsValue(config.policy);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <PageContainer header={{ title: "安全与额度", subTitle: "请求防刷、并发控制与模型消耗保护" }}>
      <main id="main-content">
        <Space vertical size="middle" style={{ width: "100%" }}>
          {error && <Alert type="error" showIcon title={error} />}
          {notice && <Alert type="success" showIcon title={notice} />}
          {status?.paused && (
            <Alert type="warning" showIcon title="新的模型调用已暂停；历史查看与取消运行仍可用。" />
          )}
          {status?.alerts.map((text) => (
            <Alert key={text} type="warning" showIcon title={text} />
          ))}
          <ProCard
            title="今日额度"
            extra={
              <Button loading={busy} onClick={() => void refresh()}>
                刷新用量
              </Button>
            }
          >
            <Typography.Paragraph>
              日期：{status?.day ?? "加载中"} · {status?.timezone}
              。安全占额包含实际用量、在途预留和未知用量保守占额，与供应商账单可能不同。
            </Typography.Paragraph>
            {status && (
              <>
                {(
                  [
                    ["我的额度", status.user],
                    ["当前租户", status.tenant],
                    ["整个平台", status.platform],
                  ] as const
                ).map(
                  ([label, scope]) =>
                    scope && (
                      <Descriptions
                        key={label}
                        title={label}
                        size="small"
                        bordered
                        column={{ xs: 1, sm: 2, lg: 4 }}
                        items={[
                          {
                            key: "limit",
                            label: "每日额度",
                            children: scope.limit.toLocaleString(),
                          },
                          {
                            key: "remaining",
                            label: "剩余额度",
                            children: scope.remaining.toLocaleString(),
                          },
                          {
                            key: "actual",
                            label: "实际 Token",
                            children: scope.actualTokens.toLocaleString(),
                          },
                          {
                            key: "reserved",
                            label: "在途预留",
                            children: scope.reservedTokens.toLocaleString(),
                          },
                          {
                            key: "unknown",
                            label: "未知占额",
                            children: scope.unknownTokens.toLocaleString(),
                          },
                          {
                            key: "unknownCalls",
                            label: "未知用量调用",
                            children: scope.unknownCalls,
                          },
                          { key: "calls", label: "模型调用数", children: scope.calls },
                          {
                            key: "charged",
                            label: "安全占额",
                            children: scope.chargedTokens.toLocaleString(),
                          },
                        ]}
                      />
                    ),
                )}
                <Space wrap style={{ marginTop: 16 }}>
                  <Tag>我的运行：{status.activeUserRuns}</Tag>
                  {status.activePlatformRuns !== undefined && (
                    <Tag>平台运行：{status.activePlatformRuns}</Tag>
                  )}
                  <Tag>我被拦截的请求（本进程）：{status.rejectedRequests}</Tag>
                </Space>
              </>
            )}
          </ProCard>
          {isAdmin && (
            <ProCard
              title="保护配置"
              extra={
                <Button disabled={busy} onClick={() => void reload()}>
                  重新载入配置
                </Button>
              }
            >
              <Alert
                type="info"
                showIcon
                title="这是部署级配置，影响本平台所有租户。用户覆盖项仅管理当前租户。"
                description="保存不会清零已用额度。单次运行限制与平台启动策略取更严格值；调整重置时区可能改变当天预算窗口。入口代理和供应商侧额度仍需部署管理员配置。"
              />
              <Form
                form={form}
                layout="vertical"
                disabled={!configuration || busy}
                style={{ marginTop: 20 }}
              >
                <Form.Item name="paused" label="暂停新的模型调用" valuePropName="checked">
                  <Switch checkedChildren="已暂停" unCheckedChildren="允许调用" />
                </Form.Item>
                <Form.Item name="timezone" label="每日额度重置时区" rules={[{ required: true }]}>
                  <Select
                    options={[
                      { value: "Asia/Shanghai", label: "北京时间（每日 00:00）" },
                      { value: "UTC", label: "UTC（每日 00:00）" },
                    ]}
                  />
                </Form.Item>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                    gap: "0 24px",
                  }}
                >
                  {fields.map((f) => (
                    <Form.Item
                      key={f.name}
                      name={f.name}
                      label={f.label}
                      rules={[{ required: true, type: "integer", min: f.min, max: f.max }]}
                    >
                      <InputNumber
                        min={f.min}
                        max={f.max}
                        precision={0}
                        style={{ width: "100%" }}
                      />
                    </Form.Item>
                  ))}
                </div>
                <Typography.Title level={5}>指定用户每日额度</Typography.Title>
                <Typography.Paragraph type="secondary">
                  租户标识必须为当前登录租户；用户标识取可信身份系统中的 ID。
                </Typography.Paragraph>
                <Form.List name="userOverrides">
                  {(items, { add, remove }) => (
                    <Space vertical style={{ width: "100%" }}>
                      {items.map((item) => (
                        <Space key={item.key} wrap align="start">
                          <Form.Item name={[item.name, "tenantId"]} rules={[{ required: true }]}>
                            <Input
                              maxLength={200}
                              placeholder="当前租户 ID"
                              aria-label="租户标识"
                            />
                          </Form.Item>
                          <Form.Item name={[item.name, "userId"]} rules={[{ required: true }]}>
                            <Input maxLength={200} placeholder="用户 ID" aria-label="用户标识" />
                          </Form.Item>
                          <Form.Item
                            name={[item.name, "dailyTokens"]}
                            rules={[{ required: true, type: "integer", min: 1000, max: 100000000 }]}
                          >
                            <InputNumber
                              min={1000}
                              max={100000000}
                              placeholder="每日额度"
                              aria-label="用户每日额度"
                            />
                          </Form.Item>
                          <Button danger onClick={() => remove(item.name)}>
                            移除
                          </Button>
                        </Space>
                      ))}
                      <Button disabled={items.length >= 200} onClick={() => add()}>
                        添加用户额度
                      </Button>
                    </Space>
                  )}
                </Form.List>
                <Button
                  type="primary"
                  loading={busy}
                  disabled={!configuration}
                  style={{ marginTop: 24 }}
                  onClick={() => void save().catch(() => undefined)}
                >
                  保存配置
                </Button>
              </Form>
            </ProCard>
          )}
          <Alert
            type="info"
            showIcon
            title="计量与保护边界"
            description="调用前按序列化输入字节、输出上限和协议余量保守预留，返回后按供应商实际 Token 结算。未知用量保持占额，失败和取消不保证免费。这里不提供金额硬封顶，也不能阻止泄露的供应商密钥被直接调用。"
          />
        </Space>
      </main>
    </PageContainer>
  );
}
