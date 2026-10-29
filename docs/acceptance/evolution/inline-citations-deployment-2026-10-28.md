# 正文来源引用部署记录 · 2026-10-28

用户明确授权 Codex 直接执行本次部署所需 pnpm 命令，并由用户后续完成真实验收。本次授权覆盖此前由用户执行 pnpm 的会话约束，仅用于本次已授权部署。

## 更新结果

- 发布包 packedAt：2026-10-28T10:12:54.099Z（北京时间 18:12:54）。
- 执行 pnpm pack:local、deploy/local-compose.ps1 start，更新 assistant-agents 平台的 Agent Server、Web、Embed。业务系统和独立 MCP 未更新、未重启。
- Server 镜像：1d462a38f101d1d1ac3a3c553dba53686726b77bd22fbe234b1ceda2966a012f。
- Web 镜像：533296b7e0b8ea1b43a4d1239cee0808f6f4a9d99af854818916f72b7a291b45。
- Embed 镜像：83cd0c52149da8c1f012faa59c108bd52c9516f719630a41b73d70f1f77d8c5e。
- Compose 更新完成且等待检查通过；PostgreSQL 与 Agent Server 健康，Web/Embed 入口正常。
- 首次沙箱内打包因无法解析实际存在的 pdfjs-dist 模块失败；完整本机权限下重新打包成功，没有修改依赖版本或锁文件来绕过。

## 备份与回退

- 更新前 queued/running Run 为 0；停止 Agent Server 写入后，备份 PostgreSQL、附件卷、环境/身份/MCP/Compose/附件配置，保留旧镜像回滚标签。未打印、轮换或提交凭证。
- 备份目录：E:/Deep-Agents-AI-Assistant/.data/deployment-backups/citations-20261028101358。
- database.dump 为 223808 字节，SHA-256：ca858966f64380da3ab396f74f97e775fc0de28c321fcad4c206ed43e9691a1f，pg_restore --list 格式检查通过。
- attachments.tar.gz 为 495 字节，SHA-256：d286f56e46abfd4cd31af9a5706f40692315f64278968448887e09227b84f125。
- manifest.json 保存旧镜像 ID、回滚标签与备份摘要；rollback-images.yml 可作为既有三份 Compose 之后的镜像覆盖，使用 up -d --no-build 恢复旧应用镜像。不自动恢复数据库或附件，不删除数据卷。备份含私有信息，仅保存在 Git 忽略目录。

## 已完成的验证

- node deploy/verify-local.mjs 通过：四服务、Web/Embed/API 入口、未认证会话 401。
- HTTP 取得的 Web/Embed HTML 和入口 JS/CSS 的 SHA-256 与新部署包逐项一致；两个入口脚本均包含正文引用组件。
- 实际 Agent Server 容器中已存在本次工具结果引用实现。
- 未认证访问来源接口返回 401。
- 历史 Run 数量保持 completed 16、failed 2、interrupted 3；没有为部署检查创建 Run 或调用模型/业务工具。
- 验证结果保存于备份目录 verification.json，时间为北京时间 18:17:48。
- 此前 typecheck（含 build）、lint、test:ag-ui-chat-core、test:mcp-1、test:mcp-http、test:runtime-policy 通过来自用户反馈；本次直接执行的部署打包构建与检查也通过，未重新执行全部测试。

## 待用户真实验收

完整刷新独立 Web 和业务宿主页面，必要时重新登录（重启会清空内存业务凭证）。发起新的只读业务查询，检查事实后的来源编号、重复引用编号一致、点击当前权限核验、刷新历史恢复、键盘操作，以及独立 Web/嵌入助手表现。旧回答不补造正文标记。真实验收由用户后续执行，以上部署检查不等于真实模型和业务验收通过。
