/** 集中导出当前模块的公共 API。 */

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
export type {
    ApprovedPlatformExtension,
    ConfiguredPlatformExtension,
    PlatformExtensionApproval,
    PlatformExtensionDefinition,
    PlatformExtensionManifest,
    PlatformExtensionModule,
    PlatformExtensionModuleImporter,
    PlatformExtensionRuntime,
    PlatformExtensionSkillManifest,
    PlatformExtensionSnapshot,
    PlatformExtensionToolManifest,
    PlatformJsonObjectSchema,
    PlatformToolAuthorizationRequest,
    PlatformToolAuthorizer,
    PlatformToolContribution,
    PlatformToolInvocationContext,
} from "./types.js";
