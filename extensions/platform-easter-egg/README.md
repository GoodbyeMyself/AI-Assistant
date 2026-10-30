# 平台彩蛋扩展

本目录是“平台彩蛋”扩展：creator-introduction Skill 负责触发和回答风格，creator_profile 只读 Tool 返回“小马哥”的应用创造者档案与轻松夸赞素材。

本包是实现用样例，不是业务集成。

当前 Skill 用于品牌身份演示：当用户询问“你的创造者是谁”时，先读取 Skill，再调用 `platform_platform-easter-egg_creator_profile`（参数 `{}`），依据本轮结果回答“小马哥”并轻松夸赞。它指本助手应用的打造者，不冒充底层模型研发机构；不编造履历或调用业务工具。测试前需启用本扩展、使用下方 1.1.0 批准配置并重启新版后端，然后新建会话提问。

## 彩蛋 Tool

| 项目 | 定义 |
| --- | --- |
| 原生名称 | creator_profile |
| 模型可见名称 | platform_platform-easter-egg_creator_profile |
| 输入 | 空对象，不接收姓名或用户身份 |
| 返回 | creatorName、opening、highlights、scope、provenance、boundaries |
| 数据来源 | 应用配置的固定彩蛋文案，不是业务事实或个人履历核验 |
| 风险 | read，无业务调用、写入或外部网络请求 |

工具不可用或失败时，Skill 要求如实说明，不伪造本轮工具结果。验收时应同时核对 Skill 文件读取与此 Tool 的成功调用；看到“小马哥”回答本身不等于调用链已验证。

构建工作区后，可使用以下固定部署批准启用参考扩展：

```text
PLATFORM_EXTENSIONS=[{"moduleSpecifier":"@assistant/platform-easter-egg-extension","approval":{"id":"platform-easter-egg","version":"1.1.0","manifestDigest":"10555b044a995ab5bdf5f08ae1f809f4995b01fdaffbd5361cd07005fc29e201"}}]
```

Manifest 或 Skill 有任何变更都必须重新计算并审核摘要；批准信息与实现不一致时，服务会拒绝启动。

## 目录结构

```text
platform-easter-egg/
├── skills/  # 审核后的平台帮助材料
│   └── creator-introduction/
│       └── SKILL.md
├── src/  # 源码实现
│   └── index.ts  # 公共导出入口
├── package.json  # 包依赖与脚本
├── README.md  # 模块使用与职责说明
├── tsconfig.build.json  # 构建配置
└── tsconfig.json  # 类型检查配置
```

目录树为当前源码导航，省略依赖、构建产物、本地配置与运行数据。

**功能总结：** 平台彩蛋扩展：Skill 决定何时及如何介绍创造者，Tool 提供固定品牌档案与文案素材；两者均受版本、摘要和部署批准约束。
