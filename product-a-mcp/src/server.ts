/** server 模块；所属目录：product-a-mcp/src。 */

import { McpServer } from "@modelcontextprotocol/server";
import { loadConfiguredTools } from "./configured-tools/load.js";
import { registerConfiguredTools } from "./configured-tools/register.js";
import type { ConfiguredTool } from "./configured-tools/schema.js";
import { loadProductASkills, type ProductASkillCatalog } from "./skills/load.js";
import { registerProductASkills } from "./skills/register.js";

/** 加载ProductA配置。 */
export function loadProductAConfiguration() {
    return { tools: loadConfiguredTools(), skills: loadProductASkills() };
}

/** Each transport owns an explicit fixed deployment snapshot. Importing this module performs no I/O. */
export function createProductAMcpServer(
    configuration: {
        tools: readonly ConfiguredTool[];
        skills: ProductASkillCatalog;
    } = loadProductAConfiguration(),
): McpServer {
    const server = new McpServer(
        { name: "product-a-mcp", version: "0.1.0" },
        { maxToolInputElements: 32 },
    );
    const tools = new Map(configuration.tools.map((tool) => [tool.name, tool]));
    const catalog = JSON.parse(configuration.skills.text) as { skills: { tools: string[] }[] };
    for (const skill of catalog.skills) {
        if (skill.tools.some((name) => tools.get(name)?.risk !== "read"))
            throw new Error("Skills require existing read-only Tools.");
    }
    registerConfiguredTools(server, configuration.tools);
    registerProductASkills(server, configuration.skills);
    return server;
}
