---
name: dataset-overview
description: 当用户询问有哪些数据集、某个数据集包含什么、版本怎么演进、样本如何分布或如何统计维度时，按本流程用只读工具回答。
metadata:
  tools:
    - list_projects
    - list_datasets
    - get_dataset
    - list_dataset_versions
    - get_dataset_version
    - list_dataset_statistics_fields
    - query_dataset_statistics
    - list_dataset_samples
    - get_dataset_prepare_progress
---

# 数据集概览与统计

## 推荐顺序

1. **找到项目**：`{{tool:list_projects}}` 按 `projectName`、`projectCode`、`projectStatus` 过滤，拿到 `globalProjectId`。
2. **找到数据集**：`{{tool:list_datasets}}` 支持 `projectName`、`datasetName`、`datasetType`、`purpose`、`status`；状态含义为 draft / changing / pending_review / published。
3. **看详情**：`{{tool:get_dataset}}` 返回划分配置、来源类型与最新版本号；准备中的数据集可用 `{{tool:get_dataset_prepare_progress}}` 看进度。
4. **看版本**：`{{tool:list_dataset_versions}}` 与 `{{tool:get_dataset_version}}`；版本状态为 created / in_progress / completed / failed。
5. **看维度**：`{{tool:list_dataset_statistics_fields}}` 列出可分组字段，再用 `{{tool:query_dataset_statistics}}` 做分组或交叉透视（传 `groupFieldKey`，需要交叉时加 `pivotFieldKey`）。
6. **看样本**：`{{tool:list_dataset_samples}}` 分页取样本；需要按条件试算时用 `{{tool:preview_dataset_samples}}`，它不写入数据集。

## 回答口径

- `total` 是当前筛选条件下的总数，不等于数据集全部样本。
- 统计只覆盖当前数据集或版本；草稿与版本共存同一索引，需要版本口径时显式传 `versionId`。
- 样本原文按业务要求返回，可能含 PII；回答时只引用与问题相关的字段。
- 不要用 `{{tool:list_datasets}}` 的返回条数推断全平台数据集数量，要读 `total`。

## 边界

- 本 MCP 只读：不能创建、修改、固化或导出数据集，导出只提供任务列表查询。
