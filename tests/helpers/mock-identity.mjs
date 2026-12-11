/** 验证mock身份的行为与边界。 */

import { ServiceError } from "../../apps/agent-server/dist/shared/errors.js";

// Explicit test fixture only. Never imported by application source.
const principals = new Map([
    [
        "mock-token-user-a",
        {
            id: "user-a",
            displayName: "Mock User A",
            tenantId: "tenant-a",
            permissionScopes: ["data_map:read", "data_quality:read"],
            authorizedObjectIds: ["orders"],
            authorizationRef: "mock-auth:user-a",
        },
    ],
    [
        "mock-token-user-b",
        {
            id: "user-b",
            displayName: "Mock User B",
            tenantId: "tenant-a",
            permissionScopes: ["data_map:read"],
            authorizedObjectIds: ["customers"],
            authorizationRef: "mock-auth:user-b",
        },
    ],
    [
        "mock-token-admin",
        {
            id: "admin-a",
            displayName: "Mock Platform Admin",
            tenantId: "tenant-a",
            permissionScopes: ["data_map:read", "data_quality:read", "platform:admin"],
            authorizedObjectIds: ["orders", "customers"],
            authorizationRef: "mock-auth:admin-a",
        },
    ],
]);

export class MockIdentityProvider {
    #temporary = new Map();

    /** 提供issueTemporaryCredential。 */
    issueTemporaryCredential(principal, ttlMs = 5 * 60_000) {
        const token = `embed_${crypto.randomUUID().replaceAll("-", "")}`;
        this.#temporary.set(token, { principal, expiresAt: Date.now() + ttlMs });
        return token;
    }

    /** 提供authenticate。 */
    authenticate(authorization) {
        const token = authorization?.match(/^Bearer ([A-Za-z0-9._-]+)$/)?.[1];
        const temporary = token === undefined ? undefined : this.#temporary.get(token);
        if (temporary !== undefined && temporary.expiresAt <= Date.now()) {
            this.#temporary.delete(token);
        }
        const principal =
            token === undefined
                ? undefined
                : (principals.get(token) ??
                  (temporary !== undefined && temporary.expiresAt > Date.now()
                      ? temporary.principal
                      : undefined));
        if (principal === undefined) {
            return Promise.reject(
                new ServiceError("UNAUTHENTICATED", "Authentication required.", 401),
            );
        }
        return Promise.resolve(principal);
    }
}
