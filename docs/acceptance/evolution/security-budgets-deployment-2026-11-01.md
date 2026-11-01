# Web 安全与额度保护验证及部署记录

日期：2026-11-01。用户明确临时授权 Codex 在本轮执行 pnpm 命令、修复并部署；本授权不改写 AGENTS.md 的长期规则。

## 实际验证

使用已安装的 Node 22.17.0 与项目锁定的 pnpm 10.32.1。系统默认 pnpm 11 的预检查尝试因版本与无 TTY 中止，未执行依赖目录清除；随后切换到本地已缓存的锁定版本，没有安装新依赖或更改锁文件。

- `pnpm typecheck`：最终通过，包含全仓 build 与各包类型检查。
- `pnpm lint`：最终通过，零警告。
- `pnpm test:security`：10 项 Mock 通过、1 项 PostgreSQL 条件分支跳过；该数据库分支另行连接专用 assistant_test 实测，1 项通过、零跳过。
- `pnpm test`：最终 283 项，273 通过、10 个未设置数据库的条件分支跳过、0 失败。其余既有 PostgreSQL 条件分支不因本次安全数据库专项通过而视为通过。
- `pnpm test:identity-http`：4 项通过。
- `pnpm pack:local`：成功，发行时间 2026-11-01T10:34:04.083Z（北京时间 18:34:04）。构建保留既有非阻断大 chunk 提示及 legacy deploy 警告。
- TS/MJS 静态语法和 git diff --check 通过。完整命令日志保存在恢复点内。

验证中修复：准入包装支持同步内存 Store 与异步 PostgreSQL Store；Promise 接口的鉴权错误以拒绝返回；纯类型导入满足 Lint；未装配准入控制的测试 Runner 不要求 wait，生产 Composition Root 始终装配准入控制。AG-UI 命令专项 5 项复跑通过后再次执行全量回归。

## 浏览器 Mock 验收

使用只绑定 127.0.0.1:34519 的隔离内存应用、明确 Mock 管理员与无网络模型，提供正式构建的 Web 资源。浏览器验证 /security 表单、实际/预留/未知额度展示；将频率 5 改为 4 并开启暂停后保存成功，页面出现成功及暂停提示，服务端返回 revision=1、runsPerMinute=4、paused=true。截图保存于恢复点 security-ui-mock.png。

以上仅为隔离 Mock UI 交互，未把 Mock 身份注入线上；该页面与临时监听器已关闭。线上仍使用真实 HTTP 身份体系，配置保持 revision=0、paused=false、每用户每分钟 5 次、跨会话并发 1。没有调用真实模型或业务 MCP 工具，不能据此宣称供应商计费或真实业务集成验收完成。

## 发行、恢复点与运行范围

更新 agent-server、assistant-web、assistant-embed；PostgreSQL、MCP 和业务容器未重启。保留原实际凭证、身份配置、模型配置及 MCP 批准。运行中配置值用于 Compose 插值，避免环境文件的空占位值覆盖实际配置；未输出或重新生成密钥。

恢复点：`deploy/backups/before-security-20261101-103539`（Git 忽略，目录私有）。保存旧应用镜像标签与 ID、配置/密钥/Skills 快照；停止后端并确认无 queued/running Run 后，在暂停平台写入期间取得 PostgreSQL 自定义格式 dump（2,066,953 字节）、附件卷及归档卷。卷归档清单可读取，未执行数据恢复演练。所有新增安全表随数据库保留，未回填历史用量。

本机 Compose 2.15.1 不支持 --wait-timeout，第一次切换命令中止时脚本自动恢复旧应用镜像且恢复健康；修正为受支持的 --wait 并加调用超时后重新成功部署。失败尝试的私有恢复点保留，未进行数据库回退或删除数据。

| 服务         | 最终镜像 SHA-256                                                 | 状态                  |
| ------------ | ---------------------------------------------------------------- | --------------------- |
| Agent Server | 8839cb610658970e10989e5d0558a2e66f815c86af26916c36c5d1bf308a2a27 | running / healthy     |
| Web          | aacb2b51b11594e489e5f4c15124f6fe968c9e15825958dcaa001e83534defe3 | running / HTTP 可访问 |
| Embed        | 9ea3d28e36a1ca208b4c893ef7d6ba172e1f40cb2f7ec3a979ce07ded3ae0cd0 | running / HTTP 可访问 |

前端无容器 HEALTHCHECK，不将 Compose 的等待文案当作该检查存在的证明。

## 部署后实测

北京时间 18:36:20 的检查：

- `node deploy/verify-local.mjs` 通过；两个 Nginx 容器 `nginx -t` 通过。
- /security 页面入口与发行包 HTML 相同；Web 2 个、Embed 3 个入口 JS/CSS HTTP 哈希匹配。另有 9 个关键服务端/契约模块与发行包哈希匹配。
- `/api/v1/security/configuration` 和 `/api/v1/security/status` 在直连 API、Web 代理、Embed 代理共 6 个匿名检查均为 401。
- 两个代理入口分别以并发 5 发起 60 个公开 openapi 请求，各返回 31 个 200、29 个 429；不断伪造 X-Forwarded-For 不绕过 socket IP 限流。未访问业务查询或触发模型。
- 新安全表与默认配置初始化成功。部署前后真实 Token 记录条数、MCP 配置摘要和模型配置摘要一致，未添加验证用的线上模型调用或改动批准。

## 结论与后续边界

本阶段命令门禁、独立安全 PostgreSQL 专项及部署检查通过。用户现在可在 http://127.0.0.1:8080/security 登录后管理配置。

真实账号的浏览器保存、正常模型调用/取消/额度耗尽和供应商账单核对仍属于后续实际使用验收；本次未为验收消耗真实模型 Token。保护性字节预留不是精确 Token 或金额硬封顶；密钥平台外盗用仍需供应商侧保护。没有自动推进其他开发阶段。
