/** 将 Skill 目录与 catalog JSON 注册为 MCP Resource（传输层已有 HTTP 认证）。 */

import type { McpServer } from "@modelcontextprotocol/server";
import { SKILL_CATALOG_URI, type GovernanceSkillCatalog } from "./load.js";

/** 注册 catalog 与各 Skill 文件 URI，mimeType 区分 JSON 与 Markdown。 */
export function registerGovernanceSkills(server: McpServer, catalog: GovernanceSkillCatalog): void {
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
