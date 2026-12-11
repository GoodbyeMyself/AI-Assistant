/** MCP 管理发现快照及其归属、连接指纹和有效期检查。 */

import type { VerifiedPrincipal } from "@assistant/context";
import { invalidConnectionConfiguration } from "./connection-configuration.js";

interface DiscoveryBinding {
    owner: string;
    serverId: string;
    fingerprint: string;
    expiresAt: number;
}

/** 工具和 Skills 分别保存快照，共用失效与读取条件。 */
export class ConnectionDiscoveries<T> {
    private readonly snapshots = new Map<string, DiscoveryBinding & T>();

    /** 保存本次发现结果及其绑定信息。 */
    set(id: string, snapshot: DiscoveryBinding & T) {
        this.snapshots.set(id, snapshot);
    }

    /** 移除同一连接的旧结果，同时清理其他已过期快照。 */
    invalidate(serverId: string, now: () => number) {
        for (const [id, snapshot] of this.snapshots) {
            if (snapshot.serverId === serverId || snapshot.expiresAt <= now())
                this.snapshots.delete(id);
        }
    }

    /** 仅向同一租户和操作者返回仍匹配当前连接的快照。 */
    requireCurrent(
        id: string,
        serverId: string,
        principal: VerifiedPrincipal,
        fingerprint: () => string,
        now: () => number,
        message: string,
    ) {
        const snapshot = this.snapshots.get(id);
        if (
            !snapshot ||
            snapshot.owner !== `${principal.tenantId}:${principal.id}` ||
            snapshot.serverId !== serverId ||
            snapshot.fingerprint !== fingerprint() ||
            snapshot.expiresAt <= now()
        )
            throw invalidConnectionConfiguration(message);
        return snapshot;
    }
}
