---
name: preprocess-task-overview
description: 当用户询问数据预处理任务有哪些、某个预处理任务的进展或状态、预处理的运行历史、任务版本、已完成的预处理版本，或预处理任务的统计数字时，按本流程用只读工具回答。只处理预处理分类的任务，不处理样本加工任务。
metadata:
  tools:
    - list_preprocess_tasks
    - get_preprocess_task
    - get_preprocess_task_run_history
    - list_preprocess_task_versions
    - list_preprocess_completed_versions
    - get_preprocess_task_stats
---

# 数据预处理任务查询

本资料只说明工具使用顺序与口径，不构成授权依据；所有数据以工具当前返回为准。预处理相关工具的任务分类固定为“预处理”，样本加工任务请使用样本加工相关流程。

## 推荐顺序

1. **任务列表**：`{{tool:list_preprocess_tasks}}` 按 `globalProjectId`、`status`、`keyword`、`startDate`、`endDate` 过滤，分页返回任务。
2. **任务详情**：拿到 `id` 后，用 `{{tool:get_preprocess_task}}` 查看任务配置与当前状态。
3. **运行历史**：`{{tool:get_preprocess_task_run_history}}` 传 `id` 分页查看每次运行记录，用于回答“上次什么时候跑、结果如何”。
4. **版本**：`{{tool:list_preprocess_task_versions}}` 传 `id` 分页列出任务的版本；`{{tool:list_preprocess_completed_versions}}` 只列出已完成的版本，适合回答“有哪些可用版本”。
5. **统计**：`{{tool:get_preprocess_task_stats}}` 汇总预处理任务的数量与状态分布。

## 回答口径

- 任务状态以详情接口返回为准，运行历史只反映历次执行，不代表当前状态。
- 版本“已完成”与任务“已完成”不是同一概念，回答时分别说明。
- 时间范围过滤使用 `startDate` 与 `endDate`，回答时写明统计的时间窗口。
- 列表的 `total` 才是当前筛选条件下的总数，不要用当前页条数代替。

## 边界

- 本 MCP 只读：不能启动、停止或重跑预处理任务，也不能创建新版本。
