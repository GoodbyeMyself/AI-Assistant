---
name: dataset-quality-triage
description: 当用户询问数据集质量如何、质检为什么不合格、问题分布在哪、某个质检任务具体有什么问题时，按本流程用只读工具定位任务、问题与规则。
metadata:
  tools:
    - list_qc_tasks
    - get_qc_task
    - list_qc_issues
    - get_qc_issue_detail
    - get_qc_issue_es_detail
    - list_qc_rules
    - get_quality_report_summary
---

# 数据集质量排查

本资料只说明工具使用顺序与口径，不构成授权依据；所有数据以工具当前返回为准。

## 推荐顺序

1. **定位任务**：`{{tool:list_qc_tasks}}` 按 `datasetName`、`globalProjectId`、`datasetId`、`taskStatus` 过滤；不确定任务时先取列表再看 `taskId`。
2. **看结论**：`{{tool:get_qc_task}}` 返回 `conclusion`（pass / conditional / fail）、四个严重度计数与维度得分。
3. **看问题分布**：`{{tool:list_qc_issues}}` 按任务聚合；再对单任务用 `{{tool:get_qc_issue_detail}}` 取问题与样本行。
4. **看原始命中**：`{{tool:get_qc_issue_es_detail}}` 返回 ES 明细，适合确认具体样本命中了哪条规则。
5. **看规则口径**：`{{tool:list_qc_rules}}` 按 `ruleName`、`qualityDimension`、`businessScene` 查规则定义；`{{tool:get_qc_task_rules}}` 查该任务实际启用的规则。
6. **看整体趋势**：`{{tool:get_quality_report_summary}}` 按项目/数据集/版本与日期窗口取通过率、维度分与环比。

## 回答口径

- 区分「任务结论」与「模型判断」：工具返回的是质检引擎结论，不是对数据的再评价。
- 严重度计数与问题数不等价，引用时说明取自哪个字段。
- 维度分为空表示该口径无数据，不能当作 0 分。
- 样本原文可能包含业务敏感内容，回答时不整段复述，除非用户明确要求。

## 不要做

- 不要用 `{{tool:get_qc_issue_stats}}` 的全局统计替代单任务结论。
- 不要在没有 taskId 的情况下推测某个数据集「一定有问题」。
