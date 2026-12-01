# Deep Agents AI Assistant 模型供应商

本仓独立维护 DeepSeek 和通义千问的声明式模型包。平台继续负责凭据、模型请求和用量。

## 图标目录

- `assets/provider-icons/` 保存用户提供的品牌原始素材。
- `providers/<id>/assets/icon.png` 保存随该供应商包发布的图标。建议使用 80 × 80 PNG，最大 16 KiB。
- 打包命令会把图标编码为可选的 `iconPng` 字段，并与清单一起签名。

## 协议与发布

- 清单字段：`protocolVersion: 1`、`id`、`version`、`name`、`regions`、`parameters`。
- `regions` 含地域 ID、显示名和调用基础地址。协议 1 使用 OpenAI 兼容调用器。调用专用参数由 `parameters` 声明。
- 制品是 `.modelpkg.json`，包含 `keyId`、Base64 清单字节 `manifest` 和 Base64 Ed25519 签名 `signature`。签名覆盖解码后的完整清单字节，SHA-256 制品摘要覆盖完整制品文件。
- 在 Node.js 22 下运行 `npm test`。设置 `MODEL_PROVIDER_SIGNING_KEY_FILE` 指向受控 Ed25519 PEM 私钥文件，然后执行 `npm run pack:provider -- deepseek release-key ./dist`。通义千问的包名为 `qwen`。独立修改各自清单版本。
- 将制品放入平台的只读目录。平台配置签名公钥和批准端点后，由管理员确认安装。密钥仅在安装后通过平台模型配置提交。

验收覆盖独立打包、版本和签名验证以及现有地域与参数的保持。
