# 平台更新部署（2026-11-04）

- 用户确认已打包；使用 deploy/out/release.json，packedAt=2026-11-04T06:08:43.916Z（北京时间14:08:43）。未自行执行 pnpm，用户本轮未提供各项门禁输出。
- 使用 assistant-agents 项目，沿用 postgres、基础、local、accounts 四份 Compose 配置及既有环境文件，更新 Server/Web/Embed 镜像和容器。不创建任何备份，不修改账号配置或密钥，不删除数据卷。
- Docker Compose up --build --wait 成功；PostgreSQL、Agent Server、Web、Embed 均 Healthy。
- node deploy/verify-local.mjs 实际通过：四服务存在，Web/Embed/OpenAPI HTTP 正常，匿名会话请求401。
- 真实账号登录、业务 MCP 调用、管理员脱敏审计与个人连接的端到端验收未执行；健康检查不代表这些业务路径已通过。不更新 Demo/MCP 部署。

## 文档解析器补充部署

- 初次更新遗漏可选 OCR overlay，经用户指出后，追加 docker-compose.ocr.yml，创建内部 document-processing 网络和 document-parser 服务；后端沿用账号 overlay 并加载 OCR 附件配置。
- 本地环境文件生成独立随机 DOCUMENT_PARSER_TOKEN，未输出或提交秘密；未备份。解析器无宿主端口，只读文件系统、临时目录和资源限额保持。
- 五个服务均 Healthy；实际验证后端加载解析器地址及令牌、内部 health200、无认证 parse401。使用运行容器生成的无敏感英文图片，带服务认证实际 OCR 成功，识别预期文字；这不是用户上传端到端验收。
- 后续部署须同时保留 accounts 和 ocr overlay，已在 deploy/README.md 明确记录。
