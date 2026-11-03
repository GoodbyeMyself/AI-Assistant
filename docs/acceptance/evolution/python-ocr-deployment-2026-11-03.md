# Python OCR 开发部署记录 · 2026-11-03

## 发行与目标

2026-11-03 北京时间 22:12 左右，使用用户 14:10:04Z 发行包更新 assistant-agents 的 agent-server/Web/Embed 并启动 document-parser。按 ADR-079 未备份；数据库、业务系统和 MCP 容器未重建。后端/OCR 健康、Web/Embed/OpenAPI、匿名会话及附件 policy 拒绝、发行资源哈希、内部网络隔离和真实内部中英文合成图片识别通过。保留原账号/数据库/模型/MCP 密钥与数据卷，私有活动环境文件可重现配置；未创建测试平台身份、未调用模型，真实账号的双端上传/问答/来源定位待验收。

- 项目 assistant-agents；发行包 packedAt=2026-11-03T14:10:04.148Z。
- 保留 docker-compose.macos.json + docker-compose.accounts.yml，并叠加 docker-compose.ocr.yml。
- 未执行 pnpm（由用户完成门禁及打包），未备份、未删除数据卷或业务镜像。
- 部署前 queued/running Run 查询为空；部署后平台账号 1 个、附件 0 个。没有前后总量比对，不将这些数字声称为完整数据一致性证明。

## 实际验证

- 四个镜像构建完成：agent-server、assistant-web、assistant-embed、document-parser；平台仅重建这四个服务，postgres 与业务/MCP 继续运行。
- Docker Compose 2.15.1 不支持 --wait-timeout，初次命令在参数检查时退出、未更新；改用 --wait 后启动完成。后端与 OCR healthy，Web/Embed running。
- node deploy/verify-local.mjs 通过；8080 Web、5511 Embed、3411 OpenAPI 正常，匿名 sessions 与 attachments/policy 都返回 401。
- 从线上 agent-server 容器调用编译后的 parseWithPython，使用真实内部服务 Token 和 network：英文/中文合成 PNG 均返回 OCR、页码 1、置信度不低于 0.5，识别到预期文字。没有把这一步当作平台账号上传、业务资料质量或真实模型问答验收。
- Web/Embed index.html、后端 python-parser.js、Python server.py/engine.py 均与发行包 SHA-256 一致。
- OCR 仅连接专用 internal 网络，无公开端口、只读根文件系统；保留非 root、内存/CPU/PID/临时卷限制。
- 部署前后关键配置比对：模型加密主密钥、DATABASE_URL、MCP 委托/审计密钥、账号配置挂载及原持久卷保持一致。没有打印任何实际秘密。

## 后续更新入口

私有活动配置位于 deploy/.env.ocr.local，权限 0600，Git 忽略；包含本次 OCR 凭证及复用的运行配置，供 Compose 重现当前部署，不是备份。不得提交或贴出内容。后续操作保留这份活动配置及 OCR overlay；仅使用未启用 OCR 的旧 Compose 组合会失去本次配置。

在主仓根目录，用户先完成门禁及 pnpm pack:local，再按需更新服务：

```sh
docker compose --project-name assistant-agents --env-file deploy/.env.ocr.local -f deploy/docker-compose.macos.json -f deploy/docker-compose.accounts.yml -f deploy/docker-compose.ocr.yml up -d --build --no-deps --wait document-parser agent-server assistant-web assistant-embed
node deploy/verify-local.mjs
```

## 待页面验收

登录真实平台账号，在独立 Web 和嵌入助手分别上传中英文图片、扫描及混合 PDF，检查识别状态、发送、文档问答、页码来源、下载和历史恢复；空白/模糊页面按首版规则失败，不能误认为识别完成。模型和业务授权沿用原配置，不自动生成账号、绑定业务身份或更改工具批准。
