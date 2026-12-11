---
name: project-overview
description: 当用户询问我现在有几个项目、有哪些项目、项目总数、某个项目的详情、负责人、优先级或状态、项目的数据接入或数据标注进度、项目下有哪些标注批次时，按本流程用只读工具回答。即使用户没有提到数据集，只要问题围绕项目本身，也使用本流程。
metadata:
  tools:
    - list_projects
    - get_project
    - get_project_intake_stats
    - get_project_annotation_stats
    - list_project_annotation_batches
---

# 项目查询与进度

## 推荐顺序

1. **项目列表与数量**：`{{tool:list_projects}}` 查询全局项目分页列表，可按 `projectName`、`projectCode`、`projectStatus`、`priority`、`projectOwnerId` 过滤。回答“有几个项目”时，读取返回的 `total`，并说明统计的是当前筛选条件下的数量。不要用返回的 `rows` 条数代替总数。
2. **项目详情**：拿到 `globalProjectId` 后，用 `{{tool:get_project}}` 查看项目基本信息。
3. **接入进度**：`{{tool:get_project_intake_stats}}` 返回数据接入阶段的统计，适合回答“接入进展如何”。
4. **标注进度**：`{{tool:get_project_annotation_stats}}` 返回数据标注阶段的统计，适合回答“标注完成了多少”。
5. **标注批次**：`{{tool:list_project_annotation_batches}}` 分页列出项目下的标注批次，适合回答“项目有哪些批次”。

## 回答口径

- 项目总数以列表接口的 `total` 为准，并说明是否带了筛选条件。
- 用户没有指定项目时，先取列表确认范围，不要只看第一页就下结论。
- 接入和标注统计来自对应阶段的接口返回，回答时说明取自哪个阶段，不要把两者混为一个进度。
- 项目名称重复或不确定时，列出候选项目的编码与名称，请用户确认，不自行选定。

## 边界

- 本 MCP 只读：不能创建、修改或关闭项目。
- 项目可见范围由业务权限决定，列表为空或缺少某个项目时，不能直接判断系统中不存在该项目。
