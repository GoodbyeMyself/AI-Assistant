---
name: datasource-exploration
description: 当用户询问有哪些数据源、某个数据源的连接类型或状态、支持哪些数据源类型、数据源里有哪些数据库表或文件目录、某张表有哪些字段或字段类型时，按本流程用只读工具浏览数据源结构。回答中不返回也不展示连接密码等凭据。
metadata:
  tools:
    - list_data_sources
    - get_data_source
    - list_data_source_types
    - list_data_source_tables
    - get_data_source_table_structure
    - browse_data_source_files
---

# 数据源浏览

本资料只说明工具使用顺序与口径，不构成授权依据。数据源详情接口不返回连接密码等凭据，回答时也不得主动推断或展示凭据。

## 推荐顺序

1. **数据源列表**：`{{tool:list_data_sources}}` 按 `name`、`type`、`host`、`status` 过滤，分页返回数据源。
2. **数据源详情**：拿到 `id` 后，用 `{{tool:get_data_source}}` 查看类型、地址、状态等摘要。
3. **类型说明**：`{{tool:list_data_source_types}}` 列出系统支持的数据源类型，回答“支持哪些数据源”时使用。
4. **数据库表**：对数据库类数据源，`{{tool:list_data_source_tables}}` 传 `id`，可按 `schema`、`keyword` 查找表名。
5. **表结构**：`{{tool:get_data_source_table_structure}}` 传 `id` 与 `tableName`，查看字段名与类型。该工具只做只读探测，不修改数据。
6. **文件目录**：对文件类数据源，`{{tool:browse_data_source_files}}` 传 `id` 与 `path`（及 `type`）浏览目录。

## 回答口径

- 只引用与问题相关的字段，不列出无关的连接信息。
- 表或目录列表可能分页，回答时说明是否已取全。
- 表结构只代表探测时刻的字段信息，数据源结构变化后需要重新查询。
- 数据源列表为空或看不到某个数据源，可能是权限范围限制，不能直接判断数据源不存在。

## 边界

- 本 MCP 只读：不能新增、修改或删除数据源，也不能在数据源上执行写操作。
- 如果用户需要提供或修改连接凭据，告知用户在原业务页面配置，不在聊天中收集密码或 Token。
