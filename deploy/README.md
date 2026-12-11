# MCP 部署

当前独立部署 assistant-mcp 下两个服务：governance（发行目录 deploy/out/governance）与 high-quality-datasets（只读，发行目录 deploy/out/high-quality-datasets）。操作、配置、写回执和审计卷要求见[部署与更新](../docs/07、部署运维/01、部署与更新.md)，异常处理见[故障排查](../docs/07、部署运维/02、故障排查.md)。

所有 pnpm 由用户执行；pack:governance 内部会构建，Codex 不直接运行该脚本。pack:hqd 只复制已审阅的源码、工具与锁文件并生成工具摘要，不执行 uv 或网络安装。使用本仓环境文件与 Compose，不读取平台秘密或启动其他仓库。正常认证不要求与平台共享签名秘密；本地审计索引秘密及回执/审计卷升级保留。

high-quality-datasets 为无状态只读服务，不挂载数据卷；网关地址、clientid 与 CSRF 由环境变量注入。

开发阶段不自动备份，不删数据卷或运行镜像。部署前核对目标和配置，部署后检查健康、发行哈希、匿名拒绝，再安排真实权限与业务验收。
