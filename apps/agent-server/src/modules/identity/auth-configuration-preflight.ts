/** AUTH-102 开发环境只读配置预检；不读取、解密或迁移旧业务数据。 */

import { unsupportedBusinessRoleFields } from "./business-profile-config.js";
import { HttpProfileIdentityProvider } from "./http-profile-identity.js";

export interface AuthPreflightInput {
    platformAdminCount: number;
    activeRuns: number;
    interruptedRuns: number;
    profiles: readonly { location: "host" | "deployment"; value: unknown }[];
    targets: readonly { managementConfigured: boolean }[];
    credentialKeyConfigured: boolean;
}

/** 仅统计新配置的阻塞原因，不输出配置值、用户资料或任何凭据。 */
export function inspectAuthConfigurationPreflight(input: AuthPreflightInput) {
    const blockers = new Set<string>();
    if (input.platformAdminCount < 1) blockers.add("PLATFORM_ADMIN_MISSING");
    if (input.activeRuns > 0) blockers.add("ACTIVE_RUNS");
    if (!input.credentialKeyConfigured) blockers.add("CREDENTIAL_KEY_REQUIRED");
    const unsupportedFields: Record<string, Record<string, number>> = {};
    let invalidProfiles = 0;
    for (const profile of input.profiles) {
        const raw = profile.value;
        if (raw && typeof raw === "object" && !Array.isArray(raw)) {
            for (const field of unsupportedBusinessRoleFields) {
                if (!Object.hasOwn(raw, field)) continue;
                const fields = (unsupportedFields[profile.location] ??= {});
                fields[field] = (fields[field] ?? 0) + 1;
            }
        }
        try {
            // 构造器只检查配置与批准地址，不发请求，也不接受旧角色字段。
            new HttpProfileIdentityProvider(raw);
        } catch {
            invalidProfiles++;
        }
    }
    if (invalidProfiles) blockers.add("PROFILE_CONFIGURATION_INVALID");
    const managementMissing = input.targets.filter((target) => !target.managementConfigured).length;
    if (managementMissing) blockers.add("MANAGEMENT_CREDENTIAL_MISSING");
    return {
        reportVersion: 1,
        mode: "development-fresh",
        readOnly: true,
        preflightPassed: blockers.size === 0,
        blockers: [...blockers].sort(),
        platformAdminCount: input.platformAdminCount,
        platformAdminLoginVerified: false,
        activeRuns: input.activeRuns,
        interruptedRunsRequiringRestart: input.interruptedRuns,
        unsupportedFields,
        invalidProfiles,
        managementMissing,
        managementNetworkVerified: false,
        credentialKeyConfigured: input.credentialKeyConfigured,
        businessDataRead: false,
        migrationExecuted: false,
    };
}
