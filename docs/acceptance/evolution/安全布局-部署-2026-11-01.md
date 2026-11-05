# 安全与额度页面布局优化及部署

日期：2026-11-01。延续用户对本次安全功能验证、完善及部署的临时授权，本轮实际执行 pnpm 检查；不修改 AGENTS.md 长期规则。

## 实现范围

仅修改 apps/assistant-web/src/pages/security/SecurityPage.tsx，新增同目录 security.css。原八行额度表改为三张紧凑卡片，突出剩余量、安全占额及实际/在途/未知构成；运行及拦截信息收为摘要行。保护规则分为请求与并发、每日额度、单次运行、告警提醒四个页签，暂停开关独立成行并标明保存后生效。用户额度及计量说明默认折叠；保存栏显示版本及未保存状态，页面内粘性定位。

所有页签预先注册字段并保留表单值；校验失败切回相关分组，用户额度错误同时展开折叠区。输入显式展示单位；图标不额外贡献英文可访问名称。窄屏减少 Pro PageContainer 默认左右 40px 留白，单列表单、紧凑页签及操作栏适配。

不修改接口、权限、字段值、额度范围、运行时或账本，不新增 ADR。原管理员鉴权、租户/用户范围、Context 与 Evidence 保持原实现。

## 实际验证

- pnpm typecheck（含全仓 build）通过；pnpm lint 通过。
- 定向 Web 及依赖构建通过，最后仅 Web 构建再次通过；保留原有大 chunk 非阻断提示。
- git diff --check 通过。本次为展示及表单交互调整，未重复全量后端测试；上轮 273 项通过不冒充本次新增 UI 覆盖。
- 使用仅绑定 127.0.0.1:34519 的隔离 Mock 管理员/内存服务提供真实构建资源。1440×1000 桌面确认三卡并列及分组配置；390×844 窄屏确认单列布局、全部页签可见，documentWidth=viewportWidth=390，mainWidth=284，无整页横向溢出。
- 浏览器依次修改四组字段并提交，服务端核对 runsPerMinute=4、userDailyTokens=900000、maxOutputTokens=1024、alertPercent=70；未修改的 platformConcurrency=5、tenantDailyTokens=5000000、runTimeoutMs=120000 及空覆盖列表保持，证明分组切换不丢字段。
- 添加空用户覆盖项、折叠并从其他页签保存，页面自动定位每日额度并展开区域，必填错误可见；重新载入恢复已保存数据。截图保存在恢复点 layout-desktop-mock.png 与 layout-mobile-mock.png。上述数值仅为隔离 Mock 验收，不写入线上。
- 临时浏览器页、监听器已关闭，浏览器 viewport override 已恢复。未调用真实模型或业务工具。

## 部署与恢复

仅更新 assistant-web 镜像，发行时间 2026-11-01T12:22:06.011Z（北京时间 20:22:06），当前镜像 SHA-256 为 a17fc9aaf5d62811f996bd81f2b97d9fbbfe8fdf85a888991579d398bfc86df7。发行元数据 services=[web] 明确本次为前端更新。

恢复点 deploy/backups/before-security-layout-20261101-122205 保存旧 Web 镜像标签/ID、原 Web 产物与 release.json、截图及检查日志。未改数据库、卷、密钥或实际安全配置，无数据库迁移，不重复制作数据库恢复点；原安全功能的一致恢复点继续保留。

核对 Agent Server、Embed、PostgreSQL、MCP 的容器 ID 与更新前一致，未重启这些服务。node deploy/verify-local.mjs、Web nginx -t、/security 页面入口与两份入口 JS/CSS 的 HTTP SHA-256 检查通过。Web 代理的安全配置和状态接口匿名请求均为 401。

北京时间 20:23:04 完成最终资源核对。实际登录账号的视觉体验待用户刷新确认；Mock 截图不是线上用量截图。本次代码/构建及部署门禁通过，不自动推进其他阶段。
