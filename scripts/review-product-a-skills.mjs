/** review-product-a-skills 模块；所属目录：scripts。 */

import { fileURLToPath } from "node:url";
import { loadProductASkills } from "../product-a-mcp/dist/skills/load.js";
import { loadConfiguredTools } from "../product-a-mcp/dist/configured-tools/load.js";
import { createProductAMcpServer } from "../product-a-mcp/dist/server.js";
const skills = loadProductASkills(
    fileURLToPath(new URL("../product-a-mcp/skills/", import.meta.url)),
);
const tools = loadConfiguredTools(
    fileURLToPath(new URL("../product-a-mcp/tools/", import.meta.url)),
);
const server = createProductAMcpServer({ tools, skills });
try {
    console.log(
        JSON.stringify({ catalogDigest: skills.digest, catalog: JSON.parse(skills.text) }, null, 2),
    );
} finally {
    await server.close();
}
