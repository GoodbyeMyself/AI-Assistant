/**
 * 组装 Governance MCP Server：加载 YAML 工具与 Skill 目录，
 * 校验 Skill 依赖的 Tool 均为只读后注册到 SDK。
 */

import { McpServer } from "@modelcontextprotocol/server";
import { loadConfiguredTools } from "./configured-tools/load.js";
import { registerConfiguredTools } from "./configured-tools/register.js";
import type { ConfiguredTool } from "./configured-tools/schema.js";
import { loadGovernanceSkills, type GovernanceSkillCatalog } from "./skills/load.js";
import { registerGovernanceSkills } from "./skills/register.js";

/** 读取当前部署快照下的工具与 Skill 配置（无 I/O 副作用的纯组合）。 */
export function loadGovernanceConfiguration() {
    return { tools: loadConfiguredTools(), skills: loadGovernanceSkills() };
}

/**
 * 创建 MCP Server 实例。
 *
 * 每种传输方式在启动时固定一份 configuration 快照；
 * 导入本模块本身不触发磁盘或网络 I/O。
 */
export function createGovernanceMcpServer(
    configuration: {
        tools: readonly ConfiguredTool[];
        skills: GovernanceSkillCatalog;
    } = loadGovernanceConfiguration(),
): McpServer {
    const server = new McpServer(
        { name: "governance", version: "0.1.0" },
        { maxToolInputElements: 32 },
    );

    const tools = new Map(configuration.tools.map((tool) => [tool.name, tool]));
    const catalog = JSON.parse(configuration.skills.text) as { skills: { tools: string[] }[] };

    for (const skill of catalog.skills) {
        if (skill.tools.some((name) => tools.get(name)?.risk !== "read")) {
            throw new Error("Skills require existing read-only Tools.");
        }
    }

    registerConfiguredTools(server, configuration.tools);
    registerGovernanceSkills(server, configuration.skills);

    return server;
}
