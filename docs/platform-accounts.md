# 平台独立账号 · 第一阶段

状态：账号与按 MCP 绑定两阶段源码已实现，待用户统一运行门禁；未启用、未部署。对应 ADR-075/076，绑定使用步骤见 [按 MCP 绑定业务账号](./mcp-account-bindings.md)。

## 本阶段行为

独立 Web 可以使用平台账号登录，管理员创建、启用/停用其他账号以及重置密码；用户可修改自己的密码、退出登录。不开放公开注册。管理员入口位于左下角账号菜单中的“账号管理”。

账号及会话保存到 PostgreSQL，不能用开发 Mock 身份代替生产登录。平台用户 ID 为独立随机 ID，租户必须使用 `platform:` 命名空间；同名业务账号不会合并，不迁移或重标记既有会话、附件、引用、额度或审计归属。启用后不得随意更改 tenantId；账号迁移需要单独的明确映射和验收。

业务嵌入继续走现有业务身份与短期嵌入票据。即使同一浏览器有平台 Cookie，创建业务嵌入票据也按原业务身份认证；显式嵌入 Bearer 保持业务身份。独立平台账号不能签发业务嵌入凭证，不因平台管理员身份获得业务 MCP 权限。账号模式下，旧业务主体也不再从 Product A 角色获得 platform:* 平台管理及审计权限；业务用户仍可使用原会话和业务助手，需要管理平台时另行登录平台管理员账号。

**当前限制：** 按 MCP 绑定功能已接入：未绑定时不加载对应个人认证 MCP，绑定后仅开放当前用户的已批准工具/Skills。普通聊天与平台自身能力不依赖业务登录。业务审计还需对应业务账号的审计角色；尚未实现 OAuth、跨域 Cookie 读取、自动账号合并或高德兼容。原业务嵌入按原业务身份运行，并增加防止凭证发送到其他系统的保护。详见绑定说明。

## 安全机制

- 密码 12–128 个字符且不超过 256 UTF-8 字节；scrypt N=32768/r=8/p=1、独立随机 salt，不保存明文。
- 随机 256 位会话 Cookie：HttpOnly、SameSite=Strict、Path=/api/；生产默认 Secure。PostgreSQL 只保存会话摘要，默认有效 8 小时，可配置 1–24 小时。每账号最多保留 20 个未过期会话。
- Cookie 写请求必须具有显式批准的 Origin 与 `X-Platform-Request: 1`，拒绝跨站请求；不依据代理头自动信任 Origin。
- 登录限流为部署级 120 次/分钟、单账号 10 次/15 分钟；持久保存计数，先检查部署桶，再分配账号桶；每进程最多同时执行 4 个密码哈希。成功登录清除该账号登录计数。改密也受单账号限流。
- 停用、重置密码和修改密码使该账号所有会话失效，后续请求重新鉴权；不承诺撤销已经被模型供应商或业务系统接受的请求。新请求鉴权检查账号状态，不使用缓存角色。
- 用户创建、启停、登录、重置/修改密码记录平台操作审计，不记录密码、会话 Token 或哈希。平台管理员默认只有 platform:admin，不自动获取正文、导出、归档及密钥管理等额外审计权限。
- 初始管理员只在账号表为空时创建，使用事务锁；后续启动忽略初始化配置，不覆盖现有密码。没有初始化配置且账号表为空时失败关闭。未配置旧身份提供方时，不启用 Mock 兜底。

## 用户执行验证

仓库要求所有 pnpm 命令由用户执行：

```bash
pnpm typecheck
pnpm lint
pnpm test:platform-accounts
pnpm test:identity-http
pnpm test:mcp-1
pnpm build
```

专项包含密码、CSRF、业务/平台身份分离和会话隔离测试。PostgreSQL 专项只有提供 `PLATFORM_ACCOUNTS_TEST_DATABASE_URL` 时才执行，要求空的专用 `*_accounts_test` 数据库，拒绝已有账号表、非测试库或正在运行的平台；未配置时跳过，不能据此声称真实数据库已通过。此专项不复用生产数据库。创建的测试表会在结束时清理。

浏览器检查：不登录 Product A，独立 Web 仍可平台登录；管理员创建普通用户；普通用户不能管理账号；刷新和重启后登录状态正确；改密/停用/重置后旧会话拒绝；同浏览器同时使用业务嵌入不串身份；新账号无法读取旧业务会话或引用；未授权 MCP 不加载；退出账号后页面和聊天状态清空。上述浏览器验证尚未执行。

## 生成本地初始化配置

先通过检查并构建，再由用户在主仓根目录执行。脚本只创建初始化配置，不运行 pnpm、启动服务或覆盖已有配置。下面是 macOS zsh 命令；密码不出现在命令行参数中，不打印到终端：

```zsh
read -s "platform_admin_password?初始平台管理员密码（至少12字符）："
printf '\n'
printf '%s' "$platform_admin_password" | node scripts/init-platform-accounts.mjs
unset platform_admin_password
```

生成 `deploy/platform-accounts/config.json`：默认账号 admin，显示名称“平台管理员”，租户 platform:local，本机允许 Origin 为 http://127.0.0.1:8080 和 http://localhost:8080。配置只有加盐密码哈希，没有明文密码；不提交该目录。父目录权限 0700，单个配置文件 0644 以便绑定到容器后由 node 用户只读访问，不能把目录改为对所有本机用户可遍历。按实际部署 UID/文件系统检查读取权限。

部署前审核实际域名、端口、租户；本地调试额外端口也必须显式加入。生产使用 HTTPS、localHttp=false，并设置实际浏览器 Origin，不能使用本机 HTTP 例外。已有平台账号后可移除 bootstrapAdmin 配置，数据库会话和密码仍保留；重置初始化配置不是找回现有管理员密码的方式。请保留至少两个管理员并使用安全渠道交付初始/重置密码。

## 显式启用与更新

不修改现有真实环境文件或当前容器，使用独立 Compose 覆盖文件选择启用。启用前完成一致性数据、配置及密钥备份；不创建旧镜像备份标签，不删表或删卷。完成打包后，macOS 示例：

```bash
pnpm pack:local
docker compose --env-file deploy/.env.local \
  -f deploy/docker-compose.macos.json \
  -f deploy/docker-compose.accounts.yml \
  up -d --build --no-deps --wait agent-server assistant-web
node deploy/verify-local.mjs
```

这是文档命令，尚未执行。账号模式由 `PLATFORM_ACCOUNTS_CONFIG_FILE` 配置启用；覆盖文件将配置单文件只读挂载到 /opt/assistant/platform-accounts.json。原业务身份配置继续保留给嵌入使用，无需删除 Product A 配置。

启用或更新后，后续平台 Compose 操作也必须追加同一账号覆盖文件，否则会回到旧的登录入口（账号表保留但不再提供账号登录）。未添加该配置的既有部署维持原身份模式。必须配套更新后端和 Web，不能让新版登录页搭配不提供 auth/config 的旧后端。

回退停用账号模式时保留新增表和数据，不能把平台账号会话转换成业务账号。备份需涵盖 PostgreSQL、附件/归档卷、平台独立账号配置、既有模型与追踪密钥；本阶段没有修改 MCP-A 或 Product A 的代码和密钥。
