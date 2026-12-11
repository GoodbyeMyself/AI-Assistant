---
name: dataset-sample-browsing
description: 当用户询问某个数据集里有哪些样本、想看样本原文或样本内容、按关键词查找样本、按批次查看样本、比较数据集版本之间的样本，或想试算某种批次选择方式会选出哪些样本时，按本流程用只读工具浏览样本。
metadata:
  tools:
    - list_dataset_samples
    - list_dataset_version_samples
    - preview_dataset_samples
---

# 数据集样本浏览

本资料只说明样本浏览的顺序与口径，不构成授权依据。样本原文可能包含个人信息或业务敏感内容，回答时只引用与问题相关的部分。

## 推荐顺序

1. **工作集样本**：`{{tool:list_dataset_samples}}` 传 `datasetId`，可按 `keyword`、`source`、`sampleDestination`、`sampleBatchId`、`annotateBatchId` 过滤，分页返回样本原文。
2. **版本样本**：需要查看某个版本的样本时，用 `{{tool:list_dataset_version_samples}}` 传 `datasetId` 与 `versionId`，可用 `keyword` 过滤。
3. **试算预览**：用户想知道“按某种批次选择会选出哪些样本”时，用 `{{tool:preview_dataset_samples}}`。它只做试算，不写入数据集，结果不代表数据集已经变化。

## 回答口径

- 工作集样本和版本样本是两个口径：前者是当前可编辑的工作集，后者是某个固定版本的快照。回答时说明来源。
- `total` 是当前筛选条件下的总数，不等于数据集全部样本。
- 试算预览的结果只是预测，回答时说明它没有写入数据集。
- 只展示与问题相关的样本字段，不整段复述样本原文。

## 边界

- 本 MCP 只读：不能修改样本、不能固化版本，也不能通过试算改变数据集。
- 样本数据包含敏感信息时，若用户要求导出或大段复制，说明本流程不提供导出，并提示用户到原业务系统处理。
