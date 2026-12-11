# Deep Agents AI Assistant 模型供应商

本仓独立维护 OpenAI、通义千问、DeepSeek 和 Anthropic 四家供应商的声明式模型包。平台负责凭据、模型请求和用量。

## 图标目录

- `assets/provider-icons/` 保存用户提供的品牌原始素材。
- `providers/<id>/assets/icon.png` 保存随该供应商包发布的图标。建议使用 80 × 80 PNG，最大 16 KiB。
- 打包命令会把图标编码为可选的 `iconPng` 字段，并与清单一起签名。

OpenAI 与 Anthropic 的 `assets/icon.png` 保留各自官网声明的 180 × 180 PNG 原始字节。标识归各供应商所有，用于标识这里可安装的对应集成。[OpenAI 品牌指南](https://openai.com/brand/) · [OpenAI 官网图标](https://openai.com/apple-icon.png?apple-icon.3o0tf8iy4mx7y.png) · [Anthropic 官网](https://www.anthropic.com/news) · [Anthropic 官网图标](https://www.anthropic.com/images/icons/apple-touch-icon.png)

## 协议与发布

- 清单字段：`protocolVersion: 1`、`id`、`version`、`name`、`regions`、`parameters`。
- `regions` 含地域 ID、显示名和调用基础地址。协议 1 使用 OpenAI 兼容调用器。调用专用参数由 `parameters` 声明。
- 可选 `description` 为最多 240 字符的纯文本说明，签名后用于卡片与详情。发布包含描述的包前，平台需先支持这个字段。
- 可选 `models` 是推荐目录，每项含 API 模型名 `id`、显示名 `label`、适用的 `regionIds` 和 `capabilities`（`chat`、`tool-calling`）。在包中维护官方模型标识并随清单签名。实际账号权限通过平台的连接测试验证，用户也可以手动填写模型名。
- 制品是 `.modelpkg.json`，包含 `keyId`、Base64 清单字节 `manifest` 和 Base64 Ed25519 签名 `signature`。签名覆盖解码后的完整清单字节，SHA-256 制品摘要覆盖完整制品文件。
- 在 Node.js 22 下运行 `npm test`。设置 `MODEL_PROVIDER_SIGNING_KEY_FILE` 指向受控 Ed25519 PEM 私钥文件，然后执行 `npm run pack:provider -- deepseek release-key ./dist`。将命令中的 `deepseek` 和 `release-key` 替换为对应供应商 ID 和部署认可的发布者 ID。独立修改各自清单版本。
- 将制品放入平台的只读目录。平台配置签名公钥和批准端点后，由管理员确认安装。密钥仅在安装后通过平台模型配置提交。

## 首期供应商

| 供应商 | 打包 ID | 部署信任配置中的精确 API Base URL |
| --- | --- | --- |
| OpenAI | `openai` | `https://api.openai.com/v1` |
| 通义千问 | `qwen` | `https://dashscope.aliyuncs.com/compatible-mode/v1`、`https://dashscope-intl.aliyuncs.com/compatible-mode/v1`、`https://dashscope-us.aliyuncs.com/compatible-mode/v1` |
| DeepSeek | `deepseek` | `https://api.deepseek.com` |
| Anthropic | `anthropic` | `https://api.anthropic.com/v1` |

首期模型目录覆盖聊天与工具调用。OpenAI 使用官方 Chat Completions。Anthropic 使用官方 OpenAI SDK 兼容端点，并选择仍支持平台探测所需指定函数调用和温度设置的 Claude 型号。兼容端点采用 Claude Console 的工作区 API Key。组织级 Key 需要额外的工作区请求头，当前平台凭据表单只支持 API Key。

部署时将上表地址按供应商 ID 添加到 `MODEL_PROVIDER_TRUST.endpoints`，并将发布者公钥添加到 `keys`。管理员安装后在页面填写 API Key。测试用签名密钥与制品只用于本地验证。

## 推荐目录来源

DeepSeek 的推荐标识和工具调用能力以[官方 API 模型说明](https://api-docs.deepseek.com/quick_start/pricing/)为准。通义千问以[模型发布记录](https://www.alibabacloud.com/help/en/model-studio/newly-released-models)和[地域模型资料](https://www.alibabacloud.com/help/en/model-studio/context-cache)为准。OpenAI 参阅 [GPT-5.4 系列及参数说明](https://developers.openai.com/api/docs/guides/latest-model?model=gpt-5.4)。Anthropic 参阅 [OpenAI SDK 兼容性](https://platform.claude.com/docs/en/cli-sdks-libraries/libraries/openai-sdk)及 [Claude 模型生命周期](https://platform.claude.com/docs/en/about-claude/model-deprecations)。目录调整随插件版本发布。

验收覆盖独立打包、版本和签名验证以及现有地域与参数的保持。
