---
name: label-task-progress
description: 当用户询问标注任务的进度、有哪些标注任务、某个任务包的完成情况或统计、任务包的人员指派与完成汇总、标注审核的结果或统计、标注模板的内容、或某个标注任务下有哪些条目时，按本流程用只读工具回答。
metadata:
  tools:
    - list_label_tasks
    - list_task_packages
    - get_task_package
    - get_task_package_stats
    - get_label_task_assign_summary
    - list_label_task_items
    - list_annotation_reviews
    - get_annotation_review_stats
    - list_label_templates
    - get_label_template
---

# 标注任务进度

本资料只说明工具使用顺序与口径，不构成授权依据；进度与统计以工具当前返回为准。

## 推荐顺序

1. **标注任务列表**：`{{tool:list_label_tasks}}` 按 `globalProjectName`、`globalProjectId`、`status`、`taskPackageId`、`batchId` 过滤，返回任务及标注进度统计。
2. **任务包**：`{{tool:list_task_packages}}` 列出标注任务包，`{{tool:get_task_package}}` 查看单个任务包详情。
3. **任务包统计**：`{{tool:get_task_package_stats}}` 返回标注管理中心的任务包统计。
4. **人员指派**：`{{tool:get_label_task_assign_summary}}` 传 `taskPackageId`，查看执行人分布与完成情况。
5. **条目明细**：`{{tool:list_label_task_items}}` 传 `taskPackageId`，列出任务包下的标注条目。
6. **审核**：`{{tool:get_annotation_review_stats}}` 查看审核统计；`{{tool:list_annotation_reviews}}` 分页列出审核记录。
7. **模板**：`{{tool:list_label_templates}}` 分页列出模板，`{{tool:get_label_template}}` 查看模板详情，回答“标注要求是什么”时使用。

## 回答口径

- 进度百分比与完成数量以对应接口返回为准，引用时说明来自任务列表、任务包统计还是指派汇总。
- 指派汇总里的执行人信息只用于回答分布与进度，不对个人绩效作评价。
- 审核统计与标注完成数是两个口径，不互相替代。
- 任务列表和条目列表都可能分页，回答时使用 `total` 说明总量。

## 边界

- 本 MCP 只读：不能指派、提交、审核或修改标注任务与模板。
- 标注内容可能包含业务敏感信息，回答时只引用与问题相关的部分。
