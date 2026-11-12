---
name: workflow-tasks
description: 当用户询问我的待办、已办、我发起的流程、抄送、流程跑到哪一步或某个审批流转历史时，按本流程用只读工具回答。
metadata:
  tools:
    - list_my_todo_tasks
    - list_my_done_tasks
    - list_my_initiated_processes
    - list_my_copied_tasks
    - list_running_processes
    - list_finished_processes
    - get_process_history_tasks
    - get_process_variables
    - get_workflow_category_tree
---

# 流程与待办查询

## 推荐顺序

1. **个人视角**：`{{tool:list_my_todo_tasks}}`（待办）、`{{tool:list_my_done_tasks}}`（已办）、`{{tool:list_my_initiated_processes}}`（我发起的）、`{{tool:list_my_copied_tasks}}`（抄送）。主体由票证决定，不接受传入用户 ID。
2. **租户视角**：需要看全租户时用 `{{tool:list_tenant_todo_tasks}}` / `{{tool:list_tenant_done_tasks}}`，能否看到取决于业务权限。
3. **流程状态**：`{{tool:list_running_processes}}` 与 `{{tool:list_finished_processes}}` 按 `flowCode`、`flowName`、`nodeName`、`businessId` 过滤。
4. **流转细节**：`{{tool:get_process_history_tasks}}` 传 `businessId` 取历史节点；`{{tool:get_process_variables}}` 传 `instanceId` 取变量。
5. **分类与定义**：`{{tool:get_workflow_category_tree}}` 取分类树，`{{tool:list_workflow_definitions}}` 需要 `category` 必填。

## 回答口径

- 「我的」系列只代表当前票证对应身份，不要解释为平台全局数据。
- 待办数量不等于任务总量；分页返回的 `total` 才是当前筛选下的总量。
- 流程变量可能包含业务字段，回答时只引用与问题相关的键。
- 审批历史按业务标识查询，不保证包含审批意见全文。

## 边界

- 本 MCP 只读：不能办理、驳回、撤销、转办或启动流程。
