---
name: collection-task-diagnosis
description: 当用户询问数据接入任务或数据采集任务的状态、调度方式、最近一次执行结果、运行记录、运行日志、为什么采集失败或没有数据，或接入任务的整体统计时，按本流程用只读工具定位任务、运行记录与日志。
metadata:
  tools:
    - list_collection_tasks
    - get_collection_task
    - list_collection_runs
    - get_collection_run_log
    - get_collection_task_stats
---

# 数据接入任务排查

本资料只说明工具使用顺序与口径，不构成授权依据；任务状态与日志以工具当前返回为准。

## 推荐顺序

1. **定位任务**：`{{tool:list_collection_tasks}}` 按 `name`、`status`、`globalProjectId`、`sourceDatasourceId`、`sinkDatasourceId` 过滤。用户只给了名称时，先按名称查询；多个候选无法区分时请用户确认。
2. **看任务详情**：`{{tool:get_collection_task}}` 传 `id`，查看调度、增量、目录结构、冲突策略等配置，以及最近执行状态。
3. **看运行记录**：`{{tool:list_collection_runs}}` 传 `taskId` 分页列出该任务的每次运行，按时间定位要排查的那一次。
4. **看运行日志**：`{{tool:get_collection_run_log}}` 传运行记录的 `id`，读取那一次运行的日志，用来确认失败原因或实际接入的内容。
5. **看整体统计**：`{{tool:get_collection_task_stats}}` 按 `globalProjectId`、`name`、`status` 汇总任务数量，回答“接入任务整体情况”时使用。

## 回答口径

- 区分“任务当前状态”（来自任务详情）、“最近一次执行”（来自运行记录）与“具体失败原因”（来自运行日志）。三者不一定一致，引用时说明来源。
- 日志只回答该次运行的记录。没有日志内容时，明确说明无法确定原因，不要猜测。
- 日志可能包含路径、表名或样本信息，只引用与问题相关的行，不整段复述。
- 任务列表为空不等于系统中没有该任务，可能是筛选条件或权限导致。

## 边界

- 本 MCP 只读：不能启动、停止、重跑采集任务，也不能修改调度或配置。
- 需要修改任务时，告知用户去原业务系统操作，不在本流程中处理。
