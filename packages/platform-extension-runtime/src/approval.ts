/**
 * 将候选扩展定义与运维审批记录对齐，产出仅含已批准扩展的不可变快照。
 */

import {
    createPlatformExtensionManifestDigest,
    parsePlatformExtensionDefinition,
} from "./manifest.js";
import type { PlatformExtensionApproval, PlatformExtensionSnapshot } from "./types.js";

/**
 * 校验每个候选扩展的 Manifest 与审批记录一致，且审批列表与候选一一对应。
 */
export function createApprovedPlatformExtensionSnapshot(
    candidates: readonly unknown[],
    approvals: readonly PlatformExtensionApproval[],
): PlatformExtensionSnapshot {
    const approvalById = new Map<string, PlatformExtensionApproval>();
    for (const approval of approvals) {
        if (approvalById.has(approval.id)) {
            throw new Error(`Duplicate Platform Extension approval '${approval.id}'.`);
        }
        approvalById.set(approval.id, approval);
    }

    const approved = candidates.map((candidate) => {
        const definition = parsePlatformExtensionDefinition(candidate);
        const approval = approvalById.get(definition.manifest.id);
        if (approval === undefined) {
            throw new Error(`Platform Extension '${definition.manifest.id}' is not approved.`);
        }

        // 运行时 Manifest 摘要须与审批时记录的 version、digest 完全一致，防止静默升级。
        const manifestDigest = createPlatformExtensionManifestDigest(definition.manifest);
        if (
            approval.version !== definition.manifest.version ||
            approval.manifestDigest !== manifestDigest
        ) {
            throw new Error(`Platform Extension approval drift for '${definition.manifest.id}'.`);
        }
        approvalById.delete(definition.manifest.id);
        return Object.freeze({ definition, manifestDigest });
    });

    // 配置中声明的审批未全部出现在候选列表中时拒绝加载，避免部分扩展未挂载却视为已批准。
    if (approvalById.size > 0) {
        throw new Error(
            `Approved Platform Extension is missing: '${approvalById.keys().next().value}'.`,
        );
    }
    return Object.freeze({ approved: Object.freeze(approved) });
}
