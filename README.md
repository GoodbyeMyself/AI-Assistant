# 平台扩展制品

样例包括内网消息接入、内网表单接入、内网告警接入。

每个包放在 `extensions/<包 ID>/`，目录名与清单里的 `id` 一致。

- `manifest.json` 保存名称、简介、版本、标签和动作。
- `icon.png` 是网页卡片图标。建议使用 128 × 128 的正方形 PNG，最大 256 × 256、32 KiB。
- `plugin.mjs` 是隔离运行的实现，`plugin.test.mjs` 验证其行为。

运行 `npm test`。发布环境通过 `INTEGRATION_SIGNING_KEY_FILE` 提供 Ed25519 私钥路径。签发时图标、清单和代码会一起进入签名。替换图标后，发布时提高 `manifest.json` 版本并重新签发。

- 批量签发：`npm run pack -- <发布者ID> <输出目录>`
- 单独签发：`npm run pack -- <发布者ID> <输出目录> internal-message`

将签名制品放入运行服务配置的 `INTEGRATION_EXTENSION_DIR`，并在「集成」刷新目录。运行服务校验发布者和签名，管理员可以在网页上安装。样例容器只接收文本。
