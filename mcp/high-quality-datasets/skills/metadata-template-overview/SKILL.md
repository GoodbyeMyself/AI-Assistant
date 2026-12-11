---
name: metadata-template-overview
description: 当用户询问有哪些元数据模板、某个元数据模板包含哪些字段、字段的下拉选项是什么、模板绑定了哪些项目、模板的统计情况，或样本的业务元数据是什么、某批样本的元数据统计如何时，按本流程用只读工具回答。
metadata:
  tools:
    - list_metadata_templates
    - get_metadata_template
    - get_metadata_template_stats
    - list_metadata_template_fields
    - list_metadata_template_options
    - list_metadata_template_bindings
    - list_sample_metadata
    - get_sample_metadata
    - get_sample_metadata_stats
---

# 元数据模板与样本元数据

本资料只说明工具使用顺序与口径，不构成授权依据；所有数据以工具当前返回为准。

## 推荐顺序

1. **模板列表**：`{{tool:list_metadata_templates}}` 按 `templateName`、`status`、`scope` 过滤，分页返回模板。
2. **模板详情**：拿到 `templateId` 后，用 `{{tool:get_metadata_template}}` 查看模板基本信息，用 `{{tool:get_metadata_template_stats}}` 查看统计（可按 `scope`、`status` 过滤）。
3. **字段定义**：`{{tool:list_metadata_template_fields}}` 传 `templateId` 列出字段；字段的可选值用 `{{tool:list_metadata_template_options}}` 查看下拉选项。
4. **绑定关系**：`{{tool:list_metadata_template_bindings}}` 传 `templateId` 查看已绑定的项目。
5. **样本元数据列表**：`{{tool:list_sample_metadata}}` 传 `projectId`，可按 `sampleBatchId`、`annotateBatchId` 过滤，`fieldFiltersJson` 用于按字段条件筛选。
6. **单条样本**：`{{tool:get_sample_metadata}}` 传 `sampleId` 与 `projectId` 查看业务元数据；`{{tool:get_sample_content_preview}}` 查看同一样本的内容预览。
7. **统计**：`{{tool:get_sample_metadata_stats}}` 传 `projectId`，可按批次统计元数据填写情况。

## 回答口径

- 字段定义与样本填写值是两个层次：前者说明模板要求什么，后者说明某条样本实际填了什么。引用时分开说明。
- 统计的口径取决于传入的项目或批次，回答时写明范围。
- 列表的 `total` 才是总数，不要用当前页条数代替。
- 样本内容预览可能包含业务敏感信息，只引用与问题相关的部分，不整段复述。

## 边界

- 本 MCP 只读：不能创建、修改或删除元数据模板，也不能修改样本的元数据值。
