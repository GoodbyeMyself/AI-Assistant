---
name: sample-processing-overview
description: 当用户询问样本加工任务有哪些、某个样本加工任务的进展或状态、工作包有哪些、工作包下的批次或任务列表、工作包的详情，或样本加工与预处理的工作包进度时，按本流程用只读工具回答。只处理样本加工分类的任务，预处理任务请使用预处理相关流程。
metadata:
  tools:
    - list_sample_processing_tasks
    - get_sample_processing_task
    - list_work_packages
    - get_work_package
    - list_work_package_batches
    - list_work_package_tasks
---

# 样本加工任务与工作包查询

本资料只说明工具使用顺序与口径，不构成授权依据；所有数据以工具当前返回为准。样本加工任务的分类固定为“样本加工”。

## 推荐顺序

1. **样本加工任务列表**：`{{tool:list_sample_processing_tasks}}` 按 `globalProjectId`、`status`、`keyword`、`startDate`、`endDate` 过滤，分页返回任务。
2. **任务详情**：拿到 `id` 后，用 `{{tool:get_sample_processing_task}}` 查看任务配置与状态。
3. **工作包列表**：`{{tool:list_work_packages}}` 按 `globalProjectId`、`packageName`、`status`、`packageCategory` 过滤。该接口同时包含样本加工和预处理两类工作包，回答时注意区分 `packageCategory`。
4. **工作包详情**：拿到工作包 `id` 后，用 `{{tool:get_work_package}}` 查看详情。
5. **工作包下的内容**：`{{tool:list_work_package_batches}}` 查看批次，`{{tool:list_work_package_tasks}}` 查看任务，两者都需要传工作包 `id`。

## 回答口径

- 任务状态以任务详情为准，工作包状态以工作包详情为准，两者不要混用。
- 工作包列表包含预处理工作包，回答“样本加工工作包”时要按分类过滤或说明。
- 列表的 `total` 才是当前筛选条件下的总数。
- 时间范围使用 `startDate` 与 `endDate`，回答时写明统计窗口。

## 边界

- 本 MCP 只读：不能创建、启动、停止或修改样本加工任务和工作包。
