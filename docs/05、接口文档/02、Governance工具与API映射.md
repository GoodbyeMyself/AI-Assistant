# Governance 工具与 API 映射

## 当前工具清单

以下依据 tools 下 YAML 静态提取，共 23 项，风险分布 read=11、write=8、destructive=4。

| Tool | 风险 | 原业务 API | 配置 |
| --- | --- | --- | --- |
| create_metadata_task | write | POST /data-metadata/tasks | [data-metadata](../../mcp/governance/tools/data-metadata/create_metadata_task.yaml) |
| delete_metadata_task | destructive | DELETE /data-metadata/tasks/{id} | [data-metadata](../../mcp/governance/tools/data-metadata/delete_metadata_task.yaml) |
| get_metadata_task | read | GET /data-metadata/tasks/{id} | [data-metadata](../../mcp/governance/tools/data-metadata/get_metadata_task.yaml) |
| get_workbench_overview | read | GET /data-metadata/workbench/overview | [data-metadata](../../mcp/governance/tools/data-metadata/get_workbench_overview.yaml) |
| list_metadata_tasks | read | GET /data-metadata/tasks | [data-metadata](../../mcp/governance/tools/data-metadata/list_metadata_tasks.yaml) |
| update_metadata_task | write | PUT /data-metadata/tasks/{id} | [data-metadata](../../mcp/governance/tools/data-metadata/update_metadata_task.yaml) |
| create_data_source | write | POST /data-source/sources | [data-source](../../mcp/governance/tools/data-source/create_data_source.yaml) |
| delete_data_source | destructive | DELETE /data-source/sources/{id} | [data-source](../../mcp/governance/tools/data-source/delete_data_source.yaml) |
| get_data_source | read | GET /data-source/sources/{id} | [data-source](../../mcp/governance/tools/data-source/get_data_source.yaml) |
| list_data_sources | read | GET /data-source/sources | [data-source](../../mcp/governance/tools/data-source/list_data_sources.yaml) |
| update_data_source | write | PUT /data-source/sources/{id} | [data-source](../../mcp/governance/tools/data-source/update_data_source.yaml) |
| create_device_collection_task | write | POST /iot-collection/tasks | [iot-collection](../../mcp/governance/tools/iot-collection/create_device_collection_task.yaml) |
| delete_device_collection_task | destructive | DELETE /iot-collection/tasks/{id} | [iot-collection](../../mcp/governance/tools/iot-collection/delete_device_collection_task.yaml) |
| get_device_collection_task | read | GET /iot-collection/tasks/{id} | [iot-collection](../../mcp/governance/tools/iot-collection/get_device_collection_task.yaml) |
| get_telemetry_overview | read | GET /iot-collection/telemetry/overview | [iot-collection](../../mcp/governance/tools/iot-collection/get_telemetry_overview.yaml) |
| list_device_collection_tasks | read | GET /iot-collection/tasks | [iot-collection](../../mcp/governance/tools/iot-collection/list_device_collection_tasks.yaml) |
| update_device_collection_task | write | PUT /iot-collection/tasks/{id} | [iot-collection](../../mcp/governance/tools/iot-collection/update_device_collection_task.yaml) |
| create_device | write | POST /iot-device/devices | [iot-device](../../mcp/governance/tools/iot-device/create_device.yaml) |
| delete_device | destructive | DELETE /iot-device/devices/{id} | [iot-device](../../mcp/governance/tools/iot-device/delete_device.yaml) |
| get_device | read | GET /iot-device/devices/{id} | [iot-device](../../mcp/governance/tools/iot-device/get_device.yaml) |
| list_devices | read | GET /iot-device/devices | [iot-device](../../mcp/governance/tools/iot-device/list_devices.yaml) |
| update_device | write | PUT /iot-device/devices/{id} | [iot-device](../../mcp/governance/tools/iot-device/update_device.yaml) |
| validate_create_device | read | POST /iot-device/devices/validate-create | [iot-device](../../mcp/governance/tools/iot-device/validate_create_device.yaml) |

## YAML 契约

每工具一个 YAML，按 data-source、data-metadata、iot-device、iot-collection 一级服务目录维护。version=1，tools 数组包含 name、description、risk、inputSchema、request、response；加载器也接受根目录 YAML，但不接受更深服务目录与符号链接。单文件最多 256 KiB、64 工具，目录最多 128 文件、128 工具，不允许重名和 YAML alias 展开。

Schema 只接受编译器明确支持的关键字与有限 object/array/string/number/integer/boolean，object 要求 additionalProperties=false。pathParams/query/body 是原 API 字段到输入字段的映射；不执行表达式、脚本和模型 URL，不允许映射身份字段。GET/DELETE 不发送 body；read POST 必须经过明确部署审核。

response 通过 successPath 检查业务成功、dataPath 提取、wrap 包装、project 按 Schema 递归白名单投影。write 工具需要明确成功标记。输出必须是结构化数据且通过保护前后两次 Schema 校验，不回传原始响应体或凭据。

## 审核与平台批准

修改配置后审核 scripts/governance/governance-approvals.mjs 的显式路径清单和固定 SHA-256，摘要按 CRLF 归一为 LF 后计算；新增文件不能自动加入批准。打包以实际 SDK 发现声明生成 approvals.json，仍不等于平台已批准。Schema/风险或保护摘要变化后，平台重新发现并明确批准。

配置在启动时加载，无热更新；只改 YAML 不等于运行服务已更新。

依据：[加载器](../../mcp/governance/src/configured-tools/load.ts)、[Schema 与投影](../../mcp/governance/src/configured-tools/schema.ts)、[SDK 注册](../../mcp/governance/src/configured-tools/register.ts)、[部署审核](../../scripts/governance/governance-approvals.mjs)。
