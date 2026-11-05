# 附件功能部署记录 · 2026-10-27

用户授权执行部署，并自行执行完成 pnpm pack:local；Codex 没有运行 pnpm 或调用包含 pnpm 的打包脚本。此前 typecheck（含 build）、lint、附件专项、PostgreSQL 专项和全量测试通过结果均来自用户反馈。

## 更新结果

- 发布包 packedAt：2026-10-27T06:41:55.138Z（北京时间 14:41:55）。
- 执行 deploy/local-compose.ps1 start，只更新 assistant-agents 平台；未更新业务系统或独立 MCP。
- Agent Server 镜像：b773c10a4c8149ae8b57d3a3ad82446f6522edc46e2af154571cd0369360f6c4。
- Web 镜像：c79789d6f4bcdd995dfceffe36ade54411a334987ed71784aca2e8805b67b912。
- Embed 镜像：9f9ed03d6ffb9e9845887ddfc4b7277c0e24b7076059f48fa3b9003231099e0b。
- PostgreSQL 和 Agent Server 健康，Web/Embed 正常运行且 HTTP 返回 200。

## 备份与恢复

更新前确认 queued/running Run 为 0，停止旧 Agent Server 后执行 pg_dump 自定义格式备份。备份列表检查通过，文件大小 193663 字节，另存 SHA-256；旧 Server 未挂载附件卷，因此本次没有既有附件文件需要备份。原有环境文件、模型主密钥和凭证保持原样，没有打印或轮换。

快照目录：E:/Deep-Agents-AI-Assistant/.data/deployment-backups/attachments-20261027063931。该目录位于 Git 忽略的 .data 下，包含 database.dump、校验文件、旧镜像回滚标签说明、Compose/附件配置快照、rollback-images.yml 和 rollback.ps1。回滚脚本只恢复旧镜像，不回退数据库、不删除附件表或新数据卷。后续完整备份必须同时覆盖数据库与附件卷。

## 已完成的部署验证

- node deploy/verify-local.mjs 通过：平台四服务、三个 HTTP 入口和未认证会话拒绝访问。
- schema_migrations 包含 1、2；attachments 与 attachment_run_refs 已建立。
- 现有 Run 数量更新前后相同：completed 14、failed 2、interrupted 3；没有运行中任务。
- 私有卷 assistant-agents_attachment-data 挂载至 /var/lib/assistant/attachments，配置以只读方式挂载，服务用户具有目录写权限。
- 实际容器读取配置为最多 5 个文件、单个 10 MiB，允许 txt/md/csv/pdf/docx。
- HTTP 获取的 Web/Embed HTML 与本次部署包逐字节摘要一致。
- 实际 Embed CSP 允许 Blob 图片，Loader 导入的实际模块包含 allow-downloads。
- 未认证访问 policy、上传、解析文本、下载接口均返回 401。
- 只读 HTTP 验证结果保存在快照目录 verification.json。

## 待完成

本轮没有借用或伪造登录身份，没有调用真实模型或业务工具。登录后的真实文档上传、双端问答、刷新恢复和下载仍待验收，不能用上述部署检查替代。宿主业务页面应完整刷新，以重新加载 Loader 并创建带新 sandbox 配置的 iframe。首期不支持图片理解、OCR、XLSX/PPTX，也没有部署杀毒引擎。
