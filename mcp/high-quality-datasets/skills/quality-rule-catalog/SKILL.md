---
name: quality-rule-catalog
description: 当用户询问质检规则有哪些、某条规则是什么意思、规则属于哪个分类或质量维度、某种数据类型或数据集类型支持哪些规则、预设规则是什么、规则场景有哪些，或各数据类型的规则统计时，按本流程用只读工具查询规则目录。
metadata:
  tools:
    - list_qc_rules
    - list_qc_rule_categories
    - list_qc_rule_dataset_types
    - list_qc_rule_presets
    - list_qc_rule_scenes
    - get_qc_rule_type_stats
    - list_qc_dimensions
---

# 质检规则目录

本资料只说明规则查询的顺序与口径，不构成授权依据。规则定义以工具当前返回为准。

## 推荐顺序

1. **分类与维度**：`{{tool:list_qc_rule_categories}}` 列出规则分类；`{{tool:list_qc_dimensions}}` 列出质量评分维度，回答“质量维度有哪些”时使用。
2. **数据集类型**：`{{tool:list_qc_rule_dataset_types}}` 列出规则支持的数据集类型。
3. **场景**：`{{tool:list_qc_rule_scenes}}` 传 `dataType`，列出该数据类型下的规则场景。
4. **规则列表**：`{{tool:list_qc_rules}}` 按 `dataType`、`categoryId`、`qualityDimension`、`businessScene`、`ruleName`、`status` 过滤，分页返回规则。
5. **预设规则**：`{{tool:list_qc_rule_presets}}` 传 `datasetType`，查看该数据集类型的预设规则组合。
6. **类型统计**：`{{tool:get_qc_rule_type_stats}}` 查看规则按数据类型的数量分布。

## 回答口径

- 规则目录描述的是“规则定义”，不代表某个数据集或某个质检任务实际启用了这些规则。判断某任务实际启用的规则，应使用质检任务相关流程。
- 预设规则是系统推荐的组合，不等于用户已经选用。
- 维度与分类是不同的划分方式，引用时说明是哪一种。
- 列表的 `total` 才是总数。

## 边界

- 本 MCP 只读：不能新增、修改或停用质检规则。
