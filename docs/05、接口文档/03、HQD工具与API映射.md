# HQD 工具与 API 映射

## 状态与范围

当前参考 High Quality Datasets（DataForge）的工具 YAML。原业务接口沿用业务网关契约。

首版只做只读，当前 98 个工具，按 16 个配置域组织（配置域见下述分域明细）。写接口、删除接口、文件上传、二进制下载、第三方代理（Dify 控制台、Label Studio、Kaggle SSO）均不纳入。

## 调用前提

| 项 | 约定 |
| --- | --- |
| 目标 | 直连 RuoYi 业务网关，不经过前端 BFF 代理 |
| 认证 | `Authorization: Bearer <业务票证>`，使用原业务系统有效票证，由调用方传入，不进入任何 Tool 参数 |
| 客户端标识 | 复用现有 `clientid`，由部署配置提供 |
| CSRF | 配置后请求携带 `X-Csrf-Token` |
| 身份内省 | `GET /system/user/getInfo`，成功建立 `userId`、`userName`、`tenantId`、`roles` |
| 成功判定 | 响应信封 `{ code, msg, data }`，业务成功以 YAML 声明为准。常见成功码为 200，部分表格接口采用 0；个别接口配置无信封响应 |
| 分页 | 入参 `pageNum`、`pageSize`；返回 `{ rows, total }`，部分接口把分页结果包在 `data` 内 |
| 分页上限 | `pageNum >= 1`，`pageSize` 默认 20、上限 50，由执行器强制，模型不可突破 |
| 请求约束 | 禁止重定向，单次超时 15 秒，响应体上限 1 MiB，深度不超过 8、节点不超过 50000 |
| 时间格式 | 日期时间使用后端接受的字符串（`YYYY-MM-DD` 或 `YYYY-MM-DD HH:mm:ss`），不做本地时区换算 |

## 工具总览

共 98 项，全部为 read。

| Tool | 域 | 原业务 API |
| --- | --- | --- |
| get_workbench_overview | 工作台 | 聚合 8 个只读接口 |
| list_projects | 项目管理 | GET /label/globalProject/list |
| get_project | 项目管理 | GET /label/globalProject/{globalProjectId} |
| list_datasets | 数据集管理 | GET /dataset/manage/list |
| get_dataset | 数据集管理 | GET /dataset/manage/{datasetId} |
| list_dataset_versions | 数据集管理 | GET /dataset/manage/{datasetId}/versions |
| get_dataset_version | 数据集管理 | GET /dataset/manage/{datasetId}/versions/{versionId} |
| list_dataset_statistics_fields | 数据集管理 | GET /dataset/manage/{datasetId}/statistics/fields |
| query_dataset_statistics | 数据集管理 | POST /dataset/manage/statistics/group |
| get_dataset_prepare_progress | 数据集管理 | GET /dataset/manage/{datasetId}/prepare-progress |
| list_dataset_export_tasks | 数据集管理 | GET /dataset/manage/exports |
| list_data_sources | 数据源管理 | GET /datasource/list |
| get_data_source | 数据源管理 | GET /datasource/{id} |
| get_data_source_table_structure | 数据源管理 | POST /datasource/{id}/table-structure |
| list_collection_tasks | 数据接入 | GET /datacollection/task/list |
| get_collection_task | 数据接入 | GET /datacollection/task/{id} |
| list_preprocess_tasks | 数据预处理 | GET /dify/task-reform/list（常量 preprocess） |
| get_preprocess_task_run_history | 数据预处理 | GET /dify/task-reform/{id}/run-history（常量 preprocess） |
| get_preprocess_task | 数据预处理 | GET /dify/task-reform/{id}（常量 preprocess） |
| list_sample_processing_tasks | 样本加工 | GET /dify/task-reform/list（常量 sample_processing） |
| list_work_packages | 样本加工 | GET /dify/workPackage/list |
| get_sample_processing_task | 样本加工 | GET /dify/task-reform/{id}（常量 sample_processing） |
| list_task_packages | 数据标注 | GET /label/task-package/list |
| list_label_tasks | 数据标注 | GET /label/task/list |
| get_task_package_stats | 数据标注 | GET /label/task-package/stats |
| get_label_task_assign_summary | 数据标注 | GET /label/task/assign/summary/{taskPackageId} |
| list_sample_metadata | 样本元数据 | GET /metadata/samples |
| get_sample_metadata | 样本元数据 | GET /metadata/samples/{sampleId} |
| list_metadata_templates | 样本元数据 | GET /metadata/templates |
| get_sample_content_preview | 样本元数据 | GET /metadata/samples/{sampleId}/content-preview |
| list_metadata_template_fields | 样本元数据 | GET /metadata/templates/{templateId}/fields |
| list_dataset_samples | 样本数据管理 | GET /dataset/manage/{datasetId}/samples |
| preview_dataset_samples | 样本数据管理 | POST /dataset/manage/preview-samples |
| list_qc_tasks | 质检任务 | GET /quality/task/list |
| get_qc_task | 质检任务 | GET /quality/task/{taskId} |
| get_qc_task_stats | 质检任务 | GET /quality/task/stats |
| get_qc_task_rules | 质检任务 | GET /quality/task/{taskId}/rules |
| get_qc_task_logs | 质检任务 | GET /quality/task/{taskId}/logs |
| list_qc_rules | 基础规则 | GET /quality/rule/list |
| list_qc_rule_presets | 基础规则 | GET /quality/rule/presets |
| list_qc_issues | 问题详情 | GET /quality/issue/list |
| get_qc_issue_detail | 问题详情 | GET /quality/issue/{taskId}/detail |
| get_quality_report_summary | 质量报告 | GET /quality/report/summary |
| list_qc_dimensions | 评分配置 | GET /quality/dimension/list |
| list_workflow_categories | 流程分类 | GET /workflow/category/list |
| list_workflow_spels | 流程表达式 | GET /workflow/spel/list |
| list_workflow_definitions | 流程定义 | GET /workflow/definition/list |
| get_workflow_definition_xml | 流程定义 | GET /workflow/definition/xmlString/{id} |
| list_running_processes | 流程监控 | GET /workflow/instance/pageByRunning |
| list_finished_processes | 流程监控 | GET /workflow/instance/pageByFinish |
| get_process_history_tasks | 流程监控 | GET /workflow/instance/flowHisTaskList/{businessId} |
| list_my_todo_tasks | 我的待办 | GET /workflow/task/pageByTaskWait |
| list_my_done_tasks | 我的已办 | GET /workflow/task/pageByTaskFinish |
| list_my_initiated_processes | 我发起的 | GET /workflow/instance/pageByCurrent |
| list_my_copied_tasks | 我的抄送 | GET /workflow/task/pageByTaskCopy |
| get_task_package | 数据标注 | GET /label/task-package/{taskPackageId} |
| list_label_task_items | 数据标注 | GET /label/task/items/{taskPackageId} |
| list_annotation_reviews | 数据标注 | GET /label/review/list |
| get_annotation_review_stats | 数据标注 | GET /label/review/stats |
| list_annotation_batches | 数据标注 | GET /label/annotationBatch/list |
| get_project_annotation_stats | 项目管理 | GET /label/globalProject/{globalProjectId}/annotationStats |
| get_project_intake_stats | 项目管理 | GET /label/globalProject/{globalProjectId}/intakeStats |
| list_project_annotation_batches | 项目管理 | GET /label/globalProject/{globalProjectId}/annotationBatches |
| get_metadata_template | 样本元数据 | GET /metadata/templates/{templateId} |
| list_metadata_template_bindings | 样本元数据 | GET /metadata/templates/{templateId}/projects |
| list_metadata_template_options | 样本元数据 | GET /metadata/templates/options |
| get_qc_task_version_stats | 质检任务 | GET /quality/task/version-stats |
| get_qc_task_recommend_rules | 质检任务 | GET /quality/task/recommend-rules |
| get_qc_issue_es_detail | 问题详情 | GET /quality/issue/{taskId}/es |
| get_qc_issue_stats | 问题详情 | GET /quality/issue/stats |
| get_workflow_category_tree | 流程分类 | GET /workflow/category/categoryTree |
| get_workflow_spel | 流程表达式 | GET /workflow/spel/{id} |
| get_process_variables | 流程监控 | GET /workflow/instance/instanceVariable/{instanceId} |
| list_tenant_todo_tasks | 流程监控 | GET /workflow/task/pageByAllTaskWait |
| list_tenant_done_tasks | 流程监控 | GET /workflow/task/pageByAllTaskFinish |
| list_data_source_types | 数据源管理 | GET /datasource/types |
| browse_data_source_files | 数据源管理 | POST /datasource/{id}/browse |
| list_data_source_tables | 数据源管理 | POST /datasource/{id}/browse-tables |
| get_collection_run_log | datacollection | GET /datacollection/run/{id}/log |
| get_collection_task_stats | datacollection | GET /datacollection/task/stats |
| list_collection_runs | datacollection | GET /datacollection/run/list |
| list_dataset_version_samples | dataset-sample | GET /dataset/manage/{datasetId}/versions/{versionId}/samples |
| get_label_template | label | GET /label/template/{id} |
| list_label_templates | label | GET /label/template/list |
| get_metadata_template_stats | metadata | GET /metadata/templates/stats |
| get_sample_metadata_stats | metadata | GET /metadata/samples/stats |
| get_preprocess_task_stats | preprocess | GET /dify/task-reform/stats |
| list_preprocess_completed_versions | preprocess | GET /dify/task-reform/preprocess/completed-versions |
| list_preprocess_task_versions | preprocess | GET /dify/task-reform/{id}/versions |
| get_qc_rule_type_stats | quality-rule | GET /quality/rule/type-stats |
| list_qc_rule_categories | quality-rule | GET /quality/rule/categories |
| list_qc_rule_dataset_types | quality-rule | GET /quality/rule/dataset-types |
| list_qc_rule_scenes | quality-rule | GET /quality/rule/scenes |
| get_work_package | sample-processing | GET /dify/workPackage/{id} |
| list_work_package_batches | sample-processing | GET /dify/workPackage/{id}/batches |
| list_work_package_tasks | sample-processing | GET /dify/workPackage/{id}/tasks |
| get_workflow_definition | workflow | GET /workflow/definition/{id} |
| list_unpublished_workflow_definitions | workflow | GET /workflow/definition/unPublishList |

## 分域明细

字段名与后端契约一致，采用 camelCase；工具入参一律为扁平标量或受限数组，不接受任意 JSON 字符串。

### 工作台

| Tool | 入参 | 说明 |
| --- | --- | --- |
| get_workbench_overview | `globalProjectId`（可选） | 复合只读工具，聚合项目、数据集、任务包、数据源、采集、我的待办、预处理与样本加工任务统计、质量报告摘要；返回 `sections` 与 `degraded` 标记 |

### 项目管理

| Tool | 入参 | 说明 |
| --- | --- | --- |
| list_projects | `pageNum`、`pageSize`、`projectCode`、`projectName`、`dataFormats`（字符串数组）、`priority`、`projectStatus`、`projectOwnerId` | 全局项目分页 |
| get_project | `globalProjectId`（必填） | 项目详情 |

### 数据集管理

| Tool | 入参 | 说明 |
| --- | --- | --- |
| list_datasets | `pageNum`、`pageSize`、`projectName`、`globalProjectId`、`datasetName`、`datasetCode`、`datasetId`、`datasetType`（枚举 `single` / `multi`）、`purpose`（7 种用途枚举）、`status`（枚举 `draft` / `changing` / `pending_review` / `published`） | 数据集分页 |
| get_dataset | `datasetId`（必填） | 详情，含状态、划分配置与准备进度 |
| list_dataset_versions | `datasetId`（必填）、`pageNum`、`pageSize` | 版本分页 |
| get_dataset_version | `datasetId`、`versionId`（必填） | 版本详情 |
| list_dataset_statistics_fields | `datasetId`（必填） | 可分组统计的业务维度 |
| query_dataset_statistics | `datasetId`、`groupFieldKey`（必填）、`versionId`、`sampleSourceType`、`groupProjectId`、`pivotFieldKey`、`selections`（最多 20 条，子结构与预览工具一致） | 只读 POST，分组或交叉透视统计 |
| get_dataset_prepare_progress | `datasetId`（必填） | 一段式保存进度 |
| list_dataset_export_tasks | `pageNum`、`pageSize`、`datasetId`、`versionId`、`status` | 导出任务分页，只返回任务信息不下载文件 |

### 数据源管理

| Tool | 入参 | 说明 |
| --- | --- | --- |
| list_data_sources | `pageNum`、`pageSize`、`name`、`type`、`host`、`status` | 数据源列表；不返回连接密码等凭据字段 |
| get_data_source | `id`（必填） | 数据源详情 |
| get_data_source_table_structure | `id`、`tableName`（必填） | 只读 POST，查询表字段结构 |

### 数据接入

| Tool | 入参 | 说明 |
| --- | --- | --- |
| list_collection_tasks | `pageNum`、`pageSize`、`name`、`sourceDatasourceId`、`sinkDatasourceId`、`status`、`incremental`、`keepDirStructure`、`readSubdirectory`、`conflictPolicy`、`globalProjectId` | 采集任务分页 |
| get_collection_task | `id`（必填） | 采集任务详情，含调度与最近执行状态 |

### 数据预处理

| Tool | 入参 | 说明 |
| --- | --- | --- |
| list_preprocess_tasks | `pageNum`、`pageSize`、`globalProjectId`、`status`、`keyword`、`startDate`、`endDate` | `packageCategory` 固定为 `preprocess`，由 YAML `queryConst` 注入 |
| get_preprocess_task_run_history | `id`（必填）、`pageNum`、`pageSize` | `packageCategory` 固定为 `preprocess` |
| get_preprocess_task | `id`（必填） | 任务详情，分类固定为 `preprocess` |

### 样本加工

| Tool | 入参 | 说明 |
| --- | --- | --- |
| list_sample_processing_tasks | `pageNum`、`pageSize`、`globalProjectId`、`status`、`keyword`、`startDate`、`endDate` | `packageCategory` 固定为 `sample_processing` |
| list_work_packages | `pageNum`、`pageSize`、`globalProjectId`、`packageCategory`（枚举 `preprocess` / `sample_processing`）、`packageName`、`status` | 工作包列表；分类作为受限业务入参 |
| get_sample_processing_task | `id`（必填） | 任务详情，分类固定为 `sample_processing` |

### 数据标注

| Tool | 入参 | 说明 |
| --- | --- | --- |
| list_task_packages | `pageNum`、`pageSize`、`globalProjectId`、`batchId`、`labelProjectId`、`taskPackageName`、`annotationTemplate`、`status`、`annotationUserId`、`beginCreateTime`、`endCreateTime` | 任务包分页 |
| list_label_tasks | `pageNum`、`pageSize`、`globalProjectName`、`status`、`globalProjectId`、`taskPackageId`、`batchId` | 标注任务分页 |
| get_task_package_stats | `globalProjectId`、`batchId`、`labelProjectId`、`taskPackageName`、`status`、`annotationUserId` | 标注管理中心统计 |
| get_label_task_assign_summary | `taskPackageId`（必填） | 指派汇总 |

### 样本元数据

| Tool | 入参 | 说明 |
| --- | --- | --- |
| list_sample_metadata | `projectId`（必填）、`pageNum`、`pageSize`、`sampleBatchId`、`annotateBatchId`、`fieldFiltersJson` | 字段筛选 JSON 作为受限字符串入参，长度上限 4096 |
| get_sample_metadata | `sampleId`（必填）、`projectId`（必填） | 元数据详情；`projectId` 走 query |
| list_metadata_templates | `pageNum`、`pageSize`、`templateName`、`scope`（枚举 `GLOBAL` / `PROJECT`）、`status` | 元数据模板分页 |
| get_sample_content_preview | `sampleId`、`projectId`（必填） | 样本内容预览；`projectId` 走 query |
| list_metadata_template_fields | `templateId`（必填） | 模板字段定义 |

### 样本数据管理

| Tool | 入参 | 说明 |
| --- | --- | --- |
| list_dataset_samples | `datasetId`（必填）、`pageNum`、`pageSize`、`sampleDestination`、`source`、`keyword`、`annotateBatchId`、`sampleBatchId` | 返回样本原文 `sampleData` 与 `annotationResult` |
| preview_dataset_samples | `sampleSourceType`（枚举 `annotated` / `reviewed`）、`selection`（受限对象，见下）、`limit`（1–50） | 只读 POST，无副作用 |

`selection` 子结构限制为：`rowId`、`globalProjectId`、`batchKind`（枚举 `annotate` / `sample`）、`annotateBatchId`、`sampleBatchId`、`taskBatchId`、`batchCode`、`versionNo`、`projectName`、`taskPackageName`、`sampleRangeMode`（枚举 `all` / `range` / `filter`）、`sampleIdPrefix`、`sampleRangeStart`、`sampleRangeEnd`、`logic`（枚举 `AND` / `OR`）、`fieldFilters`（`fieldKey`、`operator` 枚举、`value`、`valueTo`，最多 20 条）。不接受未声明的键。

### 质检任务

| Tool | 入参 | 说明 |
| --- | --- | --- |
| list_qc_tasks | `pageNum`、`pageSize`、`taskCode`、`taskName`、`datasetName`、`globalProjectId`、`datasetId`、`versionId`、`scenario`、`taskStatus`、`beginTime`、`endTime` | 质检任务分页 |
| get_qc_task | `taskId`（必填） | 任务详情，含维度指标与问题聚合 |
| get_qc_task_stats | `globalProjectId`、`datasetId`、`versionId` | 任务统计，三者均可选 |
| get_qc_task_rules | `taskId`（必填） | 任务已选规则 |
| get_qc_task_logs | `taskId`（必填） | 执行日志 |

### 基础规则

| Tool | 入参 | 说明 |
| --- | --- | --- |
| list_qc_rules | `pageNum`、`pageSize`、`dataType`、`categoryId`、`qualityDimension`、`businessScene`、`ruleName`、`status` | 规则库分页 |
| list_qc_rule_presets | `datasetType`（可选） | 按数据集类型的预设规则 |

### 问题详情

| Tool | 入参 | 说明 |
| --- | --- | --- |
| list_qc_issues | `pageNum`、`pageSize`、`taskName`、`globalProjectId`、`datasetId` | 任务级问题聚合列表 |
| get_qc_issue_detail | `taskId`（必填） | 单任务问题详情，含样本行 |

### 质量报告与评分配置

| Tool | 入参 | 说明 |
| --- | --- | --- |
| get_quality_report_summary | `globalProjectId`、`datasetId`、`versionId`、`beginDate`、`endDate` | 周期快照聚合；不触发重算（重算接口为写） |
| list_qc_dimensions | 无 | 维度与权重配置读取；权重写入接口不生成工具 |

### 流程域

| Tool | 入参 | 说明 |
| --- | --- | --- |
| list_workflow_categories | `categoryName`（可选） | 流程分类 |
| list_workflow_spels | `pageNum`、`pageSize`、`componentName`、`methodName` | 流程表达式 |
| list_workflow_definitions | `category`（必填）、`pageNum`、`pageSize`、`flowCode`、`flowName`、`isPublish` | 后端要求分类必填 |
| get_workflow_definition_xml | `id`（必填） | 流程模型 XML |
| get_process_history_tasks | `businessId`（必填） | 按业务标识查流转历史 |
| list_running_processes | `pageNum`、`pageSize`、`category`、`nodeName`、`flowCode`、`flowName`、`businessId` | 运行中流程 |
| list_finished_processes | 同上 | 已结束流程 |
| list_my_todo_tasks | `pageNum`、`pageSize`、`nodeName`、`flowCode`、`flowName` | 我的待办，主体由票证决定 |
| list_my_done_tasks | 同上 | 我的已办 |
| list_my_initiated_processes | `pageNum`、`pageSize`、`category`、`nodeName`、`flowCode`、`flowName`、`businessId` | 我发起的流程 |
| list_my_copied_tasks | `pageNum`、`pageSize`、`nodeName`、`flowCode`、`flowName` | 我的抄送 |

### 分批三明细

| Tool | 入参 | 说明 |
| --- | --- | --- |
| get_task_package | `taskPackageId`（必填） | 任务包详情 |
| list_label_task_items | `taskPackageId`（必填） | 任务包下的标注条目 |
| list_annotation_reviews | `pageNum`、`pageSize`、`taskPackageId`、`globalProjectId`、`auditStatus` | 审核分页 |
| get_annotation_review_stats | `globalProjectId`、`taskPackageId` | 审核统计 |
| list_annotation_batches | `pageNum`、`pageSize`、`globalProjectId`、`batchCode`、`status` | 标注批次分页 |
| get_project_annotation_stats | `globalProjectId`（必填） | 标注阶段统计 |
| get_project_intake_stats | `globalProjectId`（必填） | 接入阶段统计 |
| list_project_annotation_batches | `globalProjectId`（必填） | 项目下标注批次 |
| get_metadata_template | `templateId`（必填） | 模板详情 |
| list_metadata_template_bindings | `templateId`（必填） | 模板绑定项目 |
| list_metadata_template_options | 无 | 模板下拉选项 |
| get_qc_task_version_stats | 无 | 版本维度任务数 |
| get_qc_task_recommend_rules | `datasetId`、`versionId`（必填） | 推荐规则 |
| get_qc_issue_es_detail | `taskId`（必填） | ES 问题明细 |
| get_qc_issue_stats | `taskName`、`globalProjectId`、`datasetId` | 问题统计 |
| get_workflow_category_tree | `categoryName` | 分类树 |
| get_workflow_spel | `id`（必填） | 表达式详情 |
| get_process_variables | `instanceId`（必填） | 实例变量 |
| list_tenant_todo_tasks | `pageNum`、`pageSize`、`nodeName`、`flowCode`、`flowName` | 租户级待办 |
| list_tenant_done_tasks | 同上 | 租户级已办 |
| list_data_source_types | 无 | 数据源类型 |
| browse_data_source_files | `id`（必填）、`path`、`type` | 只读 POST，浏览文件目录 |
| list_data_source_tables | `id`（必填）、`schema`、`keyword` | 只读 POST，浏览数据库表 |

## 特殊机制

### 只读 POST

只读 POST 目前有五个：`preview_dataset_samples`、`query_dataset_statistics`、`get_data_source_table_structure`、`browse_data_source_files` 与 `list_data_source_tables`。YAML 以 `risk: read` 加 `side_effect: false` 声明；加载器拒绝未声明或声明为有副作用的 POST，其他方法只接受 GET。部署清单级的路径白名单尚未实现，当前依靠 YAML 静态校验与代码审阅保证。

### 常量注入

`packageCategory` 属于部署范围而非用户输入，使用 `queryConst` 固定注入，不进入 inputSchema：`list_preprocess_tasks` 与 `get_preprocess_task_run_history` 固定 `preprocess`，`list_sample_processing_tasks` 固定 `sample_processing`。

### 复合工具

`get_workbench_overview` 是唯一多上游工具，固定并发调用：项目列表、数据集列表、任务包统计、数据源列表、采集任务统计、我的待办、预处理与样本加工任务统计、质量报告摘要，项目、数据集、数据源和个人待办的列表调用将 `pageSize` 固定为 5。部分上游失败时，结果仍可成功返回，`degraded` 以字符串数组列出缺失段名。全部失败按上游失败处理。

## 输出治理

样本原文按用户决策原文返回：`sampleData`、`annotationResult`、`content-preview`、问题详情样本行不做手机号、邮箱、证件号遮盖，避免破坏语料。仍执行以下不可关闭的规则：

1. 凭据字段移除：字段名匹配 password、passwd、secret、token、apikey、credential、privatekey、connectionstring 的键整体移除。
2. 输入输出 Schema 双重校验；删除字段后结构必须仍合法。
3. 结构与体积限制：深度不超过 8、节点不超过 50000、序列化后不超过 1 MiB，超限拒绝返回而不是截断。
4. 审计：每次调用记录工具名、主体引用、页大小、脱敏命中计数，不记录样本内容与票证。

## 与 Governance 契约的差异

1. 成功判定由布尔 `successPath` 改为 `success: { path: code, equals: 200 }`。
2. 分页结构由自定义包装改为保留 `rows` 与 `total`，并强制 `pageSize` 上限。
3. 放宽 `read` 必须为 GET 的硬规则，允许经审核的只读 POST。
4. 新增 `queryConst` 部署常量注入。
5. 新增 `aggregate` 复合工具类型与部分结果降级语义。

## 首版输出 Schema 策略

98 个接口的返回体字段多且嵌套深（如 `QcReportSummaryVO`）。首版 YAML 不声明 `fields` 白名单，结果按原样返回，仅执行凭据字段移除与结构/体积限制（深度 8、节点 50000、1 MiB）。`fields` 顶层白名单已由执行器支持，触发条件与滞后问题见待办 HQD-02；用户决定于 2026-11-12 暂缓收紧，保留该能力，需要时按域声明并重新审核。

## 配置目录结构

一工具一 YAML，按业务域分子目录（`tools/<domain>/<tool>.yaml`），与 Governance 的目录约定一致；工作台聚合与样本预览为手写文件，其余由同一套渲染规则生成后逐条校验。加载器只接受根目录与一层域子目录，禁止符号链接、重复工具名与超过 256 KiB 的文件。

## 已推迟接口

以下接口已确认存在但不生成工具：各类 `stats`、`type-stats`、`version-stats` 统计；`get_preprocess_task`、`get_sample_processing_task`、`get_task_package`、`get_work_package`、`list_work_package_batches`、`list_label_task_items`、`list_metadata_template_fields` 等明细；数据源 `browse`、`browse-tables`、`table-structure`、`table-preview`；流程 `categoryTree`、`get_workflow_spel`、`unPublishList`、`xmlString`、`flowHisTaskList`、`instanceVariable`；模板与配置类；全部写与删除接口。

## 首版范围边界

1. `X-Csrf-Token` 的具体获取方式与有效期，需在真实网关上验证。
2. `/dify/task-reform` 是否对所有租户可用，或需按项目范围限制。
3. `get_project` 等项目返回体是否含成员、权限等敏感字段，需在真实响应上确认后决定是否投影。
4. 图片类接口（质检样本图、问题图）为二进制，首版不生成工具；是否以资源引用形式提供待后续决策。

## 依据

- 业务接口来源：E:\高质量数据集\high-quality-datasets\web\ruoyi-ui\src\api 下 dataset、quality、datasource、datacollection、metadata、label、dify、template、workflow 各模块。
- 调用契约：该前端 src\utils\request.ts（Bearer、clientid、CSRF、信封判定）与 src\types\global.d.ts（PageQuery）。
- 查询与返回类型：各模块 types.ts。
- 本仓对应基线：01、Governance/02、工具与API映射.md、01、Governance/03、认证与调用.md。
