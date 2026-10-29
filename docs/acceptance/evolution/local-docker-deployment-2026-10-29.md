# 本地 Docker 部署验收（2026-10-29）

## 范围与结果

用户在本次会话明确授权 Codex 执行 pnpm、构建及部署。本次仅完成主平台、Product A、Product A MCP 的本机部署，不推进新功能阶段。使用 Node 22.17.0 / pnpm 10.32.1，Docker Compose 2.15.1，Apple Silicon。

- assistant-agents：PostgreSQL、Agent Server、独立 Web、Embed 运行；数据库与服务健康检查通过，静态页面 HTTP 200。
- assistant-product-a：MySQL、Nacos、gateway、auth-center、bms-service、data-source、data-metadata、iot-device、iot-collection、web 全部运行，具备探针的服务均健康。
- assistant-mcp：product-a-mcp 健康，容器内 /health 200，未认证 /mcp 401；平台容器实际发现 22 个工具，未执行业务写操作。
- 创建各部署独立环境文件、随机密钥、数据库/附件/MCP 回执及审计持久卷；秘密不打印、不提交。旧 MySQL、Verdaccio 容器未改动，无旧数据迁移或假数据填充。

## 构建和自动验证

- 主仓：pnpm install --frozen-lockfile、pnpm typecheck（包含 build）、pnpm lint、pnpm build、pnpm test、pnpm pack:local 最终均通过。首次构建与测试失败修正后重跑；HTTP 测试须允许本机监听端口。测试替身不作为真实模型或业务操作成功。
- MCP：pnpm install --frozen-lockfile、pnpm typecheck、pnpm test、pnpm pack:product-a 通过。
- Product A 前端：pnpm install --frozen-lockfile、pnpm typecheck:govern、pnpm typecheck:portal、pnpm build:govern、pnpm build:portal 通过。
- Java：以 maven:3.9-eclipse-temurin-17 构建容器执行 mvn -B package，九模块成功；gateway 14 项、data-source 4 项测试通过。
- node deploy/verify-local.mjs 通过：页面/API 健康、未认证会话接口 401。
- Product A node deploy/verify-business-routes.mjs 通过：三个入口各 6 项真实已认证只读查询、6 项匿名 401、4 项旧路由 404，以及 2 项 Swagger 路由。首次请求发生在注册完成前返回 503，服务全部健康后重跑通过。
- 本机短期签名管理员凭证只保留内存：真实业务 /api/auth-center/me、平台 /api/v1/identity 与 /api/v1/models 为 200；两个登录页和管理端 /assistant-api/api/v1/openapi.json 为 200。此检查不代替验证码交互登录。
- 发布链接专项验证：两个仓库的 normalizer 均将包自身引用指向包根，并拒绝其他越界链接。

## 兼容性修复

- assistant-ui 高亮 Hook 改为包内相对导入；未提供 grammarState 时不传该可选字段，兼容严格 TypeScript。
- stdio 配置测试使用当前平台绝对路径和 process.execPath，移除 Windows 路径假设，不修改运行时授权校验。
- 两仓发布链接修复仅处理 package.json 确定的自身链接；其他越界路径仍拒绝。
- 主仓 deploy/docker-compose.macos.json 是旧 Compose 可直接读取的完整本地配置，保留原附件卷/配置、身份、MCP 挂载和 loopback 端口。配置与原 Compose 需要同步维护。
- Demo 仓 deploy/docker-compose.arm64.json 配合 service.arm64.Dockerfile、nacos.arm64.Dockerfile：Java 服务使用 Java 17 Jammy 原生 ARM 镜像；Nacos 从官方 2.3.2 镜像提取同一程序，使用原生 Java 17，保持配置、数据卷及内网访问。原 amd64 Java 8 模拟运行未就绪，已替换。不是生产多架构发行认证。

## 后续启动命令

以下均在对应仓库执行，配置文件已经初始化，不能重新生成数据库密码和模型加密主密钥。普通更新保留数据卷。

主仓根目录：

```bash
docker compose --env-file deploy/.env.local -f deploy/docker-compose.macos.json up -d --build --wait
```

Demo 仓 product-a/deploy：

```bash
docker compose --env-file .env -f docker-compose.yml -f docker-compose.arm64.json up -d --build --wait
```

MCP 仓 deploy：

```bash
docker compose --env-file .env.local -f docker-compose.yml up -d --build --wait
```

## 页面验收与限制

- 管理端 http://127.0.0.1:19001/user/login；门户 http://127.0.0.1:19002；独立助手 http://127.0.0.1:8080/assistant；Embed http://127.0.0.1:5511。
- 初始管理员 admin；密码位于 Demo 仓 product-a/deploy/.env 的 BMS_ADMIN_PASSWORD，仅本机查看。
- 当前没有提供真实模型 Key；登录后在 http://127.0.0.1:8080/models 配置，再验证真实对话。
- 保留历史 MCP 批准，实际发现的 22 个 Schema 摘要均与历史批准不一致；未自动批准或关闭漂移检查。管理员在 http://127.0.0.1:8080/mcp 重新测试、审核并批准所需工具。写/删除仍须逐次二次确认。
- Context/Evidence、真实模型、双端浏览器、附件交互和审批后业务操作仍待用户页面验证；本次不声称端到端模型验收通过。
- 部署与自动化检查通过；完整业务验收待用户页面确认。无权限、业务契约或平台架构目标变化，无新增 ADR。
