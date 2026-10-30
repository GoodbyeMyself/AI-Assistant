# Platform Extension Runtime

This package loads explicitly configured, deployment-trusted platform extension modules. It validates an immutable
manifest approval, creates guarded read-only platform Tools, and copies approved Skills into an isolated startup
snapshot.

It does not define business capabilities. Product data and operations continue to enter the platform only through an
approved system MCP.

Extension modules are ordinary Node.js code and are not a sandbox. The loader therefore accepts only installed bare
package names from trusted deployment configuration; it rejects paths, URLs, runtime uploads, and hot reload.

## 目录结构

```text
platform-extension-runtime/
├── src/  # 源码实现
│   ├── approval.ts
│   ├── index.ts  # 公共导出入口
│   ├── loader.ts
│   ├── manifest.ts
│   ├── skill-snapshot.ts
│   ├── skill-directory.ts  # 本地数据式 Skill 清单与批准校验
│   ├── tool-factory.ts
│   └── types.ts
├── package.json  # 包依赖与脚本
├── README.md  # 模块使用与职责说明
├── tsconfig.build.json  # 构建配置
└── tsconfig.json  # 类型检查配置
```

目录树为当前源码导航，省略依赖、构建产物、本地配置与运行数据。

**功能总结：** 平台扩展治理层：manifest/types 定义扩展形状，approval 核验批准，loader 装载可信模块，tool-factory 包装工具，skill-snapshot 固定隔离快照。

部署可通过 PLATFORM_SKILLS_DIR 额外挂载数据式纯平台 Skill 目录；此入口只读取声明、批准与文档，不加载 JS 模块或注册工具，沿用相同的只读启动快照。操作见 [Skills](../../skills/README.md)。包式 Extension 仍只接受批准的 bare package specifier。
