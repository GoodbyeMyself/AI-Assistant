/**
 * 平台扩展运行时公共入口：校验已审批 Manifest、加载部署配置的扩展模块，
 * 包装受治理的只读 Platform Tool，并将已批准 Skill 复制到隔离启动快照。
 *
 * 典型路径：`readPlatformExtensionDeploymentConfig` → `loadApprovedPlatformExtensions`；
 * 运维侧本地 Skill 目录经 `readPlatformSkillDirectory` 合并加载，
 * `preparePlatformSkillDirectoryApproval` 仅用于生成待写入的 manifest/approval 元数据。
 * 产品业务能力仍由已批准的系统 MCP 提供，本包不承载业务域 Tool 定义。
 */

export { createApprovedPlatformExtensionSnapshot } from "./approval.js";
export {
    createPlatformExtensionManifestDigest,
    parsePlatformExtensionDefinition,
} from "./manifest.js";

export { loadApprovedPlatformExtensions, readPlatformExtensionDeploymentConfig } from "./loader.js";

export { createPlatformSkillSnapshot } from "./skill-snapshot.js";
export {
    readPlatformSkillDirectory,
    preparePlatformSkillDirectoryApproval,
} from "./skill-directory.js";

export {
    createPermissionScopeAuthorizer,
    createPlatformExtensionTools,
    PlatformToolInvocationError,
} from "./tool-factory.js";

/** 对外 re-export 的类型契约；详细字段见 `./types.js`。 */
export type {
    /** 单条已批准扩展：冻结的定义与 manifest 摘要。 */
    ApprovedPlatformExtension,
    /** 部署配置中的一条扩展：bare 模块名与绑定的审批记录。 */
    ConfiguredPlatformExtension,
    /** 运维写入的审批元数据：id、version 与 manifestDigest 须与运行时一致。 */
    PlatformExtensionApproval,
    /** 扩展模块导出形状：Manifest、绝对 rootDirectory 与 Tool 实现列表。 */
    PlatformExtensionDefinition,
    /** 扩展 Manifest：apiVersion、contributes.tools/skills 声明。 */
    PlatformExtensionManifest,
    /** 动态加载的扩展包默认导出：`platformExtension` 字段供 Loader 解析。 */
    PlatformExtensionModule,
    /** 按 moduleSpecifier 加载扩展模块；测试或宿主可注入替代 import。 */
    PlatformExtensionModuleImporter,
    /** `loadApprovedPlatformExtensions` 返回值：LangChain Tool、Skill 路径与 close 生命周期。 */
    PlatformExtensionRuntime,
    /** Manifest 中一条 Skill 声明：相对路径、内容摘要与 allowedTools。 */
    PlatformExtensionSkillManifest,
    /** 全部已批准扩展的不可变集合，供 Tool 工厂与 Skill 快照使用。 */
    PlatformExtensionSnapshot,
    /** Manifest 中一条 Tool 声明：名称、只读 riskLevel 与 platform: 权限列表。 */
    PlatformExtensionToolManifest,
    /** Platform Tool inputSchema：type 为 object 的 JSON Schema 对象。 */
    PlatformJsonObjectSchema,
    /** Tool 调用前授权入参：扩展 id、工具名、所需权限与可信 runtimeContext。 */
    PlatformToolAuthorizationRequest,
    /** Tool 调用前异步授权；拒绝时抛出 `PlatformToolInvocationError`。 */
    PlatformToolAuthorizer,
    /** 扩展实现的单条 Tool：描述、inputSchema 与 execute。 */
    PlatformToolContribution,
    /** 扩展 Tool execute 的可选上下文（如 LangChain 传入的 AbortSignal）。 */
    PlatformToolInvocationContext,
} from "./types.js";
