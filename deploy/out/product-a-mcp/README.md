# Product A MCP

封装 Product A 真实治理业务网关；不再包含旧质量趋势、表样本和目录 Mock 实现。

| Tool | 真实接口 | 宿主动作键 |
| --- | --- | --- |
| list_data_sources | GET /data-source/sources | product-a.data-sources |
| get_data_source | GET /data-source/sources/{id} | product-a.data-sources |
| list_metadata_tasks | GET /data-metadata/tasks | product-a.metadata-tasks |
| get_metadata_task | GET /data-metadata/tasks/{id} | product-a.metadata-tasks |
| get_workbench_overview | GET /data-metadata/workbench/overview | product-a.workplace |
| list_devices | GET /iot-device/devices | product-a.devices |
| list_device_collection_tasks | GET /iot-collection/tasks | product-a.collection-tasks |

新增接口在 config/tools/ 下对应微服务的 YAML 声明，配置加载和受限Schema转换在 src/configured-tools。部署审核脚本 scripts/product-a-approvals.mjs 固定配置摘要和允许的工具清单；修改后需审核、重新打包MCP及刷新平台批准快照。

运行路径：http.ts → 可信业务身份内省 → YAML Tool → 原业务网关。PRODUCT_A_AUTH_MODE=business 时校验 /api/auth-center/me，拒绝禁用账户；JWT仅通过传输层转发，发现凭证不能执行业务。输出字段白名单移除连接配置、用户名和任务配置。

页面动作键只是产品语义；MCP不能生成可信导航视图。host-navigation扩展仅对宿主声明的动作生成按钮，由Product A自己的路由白名单执行跳转。

协议与HTTP本地测试在 tests/，其中Mock fetch只用于自动化测试，不是部署数据来源。Product B是独立项目，不在这套Product A部署中加载。

构建和部署、环境变量及更新步骤见 [MCP部署说明](../deploy/README.md)。

当前为四个微服务 YAML、22 个工具（含经审批 CRUD），具体字段、审批和持久回执边界见 [YAML 文档](docs/yaml-tools.md)。
