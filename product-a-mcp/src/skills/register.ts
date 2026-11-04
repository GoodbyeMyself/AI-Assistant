/** 加载与注册 Product A 的业务技能资源。 */

import type { McpServer } from "@modelcontextprotocol/server";
import { SKILL_CATALOG_URI, type ProductASkillCatalog } from "./load.js";

/** Static deployment-reviewed documents; HTTP authentication is enforced by the existing transport. */
export function registerProductASkills(server: McpServer, catalog: ProductASkillCatalog): void {
    const resources = [{ uri: SKILL_CATALOG_URI, text: catalog.text }, ...catalog.files];
    for (const resource of resources) {
        server.registerResource(
            resource.uri,
            resource.uri,
            {
                mimeType: resource.uri === SKILL_CATALOG_URI ? "application/json" : "text/markdown",
                description:
                    "Deployment-reviewed workflow documents; not authorization or business evidence.",
            },
            (uri) => ({ contents: [{ uri: uri.href, text: resource.text }] }),
        );
    }
}
