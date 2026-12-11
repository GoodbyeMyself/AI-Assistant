/** review-governance-skills 模块；所属目录：scripts。 */

import { fileURLToPath } from "node:url";
import { loadGovernanceSkills } from "../../mcp/governance/dist/skills/load.js";
import { loadConfiguredTools } from "../../mcp/governance/dist/configured-tools/load.js";
import { createGovernanceMcpServer } from "../../mcp/governance/dist/server.js";
const skills = loadGovernanceSkills(
    fileURLToPath(new URL("../../mcp/governance/skills/", import.meta.url)),
);
const tools = loadConfiguredTools(
    fileURLToPath(new URL("../../mcp/governance/tools/", import.meta.url)),
);
const server = createGovernanceMcpServer({ tools, skills });
try {
    console.log(
        JSON.stringify({ catalogDigest: skills.digest, catalog: JSON.parse(skills.text) }, null, 2),
    );
} finally {
    await server.close();
}
