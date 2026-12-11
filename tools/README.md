# 平台工具（tools）

`tools/` 存放随主仓分发的平台工具包。每个工具包独占一个目录和 npm 包，并独立维护
版本、Manifest、Tools、Skills 与测试。

```text
tools/
├── host-navigation/  # 受控导航工具
│   ├── src/  # 源码实现
│   └── README.md  # 模块使用与职责说明
├── platform-easter-egg/  # 平台彩蛋工具
│   ├── skills/  # 审核后的平台帮助材料
│   ├── src/  # 源码实现
│   └── README.md  # 模块使用与职责说明
└── README.md  # 模块使用与职责说明
```

目录树为当前源码导航，省略依赖、构建产物、本地配置与运行数据。

**功能总结：** 具体平台扩展层：宿主导航生成受控导航按钮，平台彩蛋通过创造者介绍 Skill 与只读 creator_profile Tool 配合回答；不接入产品业务 API。

## 分发与安装

主仓随部署分发宿主导航和平台彩蛋。其他平台工具可独立发布为可信 npm 包，在后端部署环境安装后，由维护者按 `PLATFORM_EXTENSIONS` 批准包名、版本及清单摘要，重启后加载。集成页展示已批准的包及其 Tool 和 Skill 数量。

## 边界

- Extension 只扩展平台能力；业务 Tool、业务 Schema、业务权限和产品 API 映射必须进入对应系统 MCP。
- Extension 不得通过相对路径或 `file:` 依赖接入运行时；部署时必须以已安装包名装载。
- 新增或升级 Extension 必须更新版本、内容摘要、Manifest 摘要和 `PLATFORM_EXTENSIONS` 批准配置，
  并在重启后生效。
- PEX-1 只开放只读 Platform Tool 和受审核 Skill；其他扩展点需要新的契约、安全评审和 ADR。

参考实现见 [`platform-easter-egg/`](platform-easter-egg/README.md)；声明式宿主导航见
[`host-navigation/`](host-navigation/README.md)。运行时契约位于
[`packages/platform-extension-runtime/`](../packages/platform-extension-runtime/README.md)。
