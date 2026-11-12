/** review-product-a-skills 模块；所属目录：scripts。 */

import { fileURLToPath } from "node:url";
import { loadProductASkills } from "../../mcp/product-a/dist/skills/load.js";
import { loadConfiguredTools } from "../../mcp/product-a/dist/configured-tools/load.js";
import { createProductAMcpServer } from "../../mcp/product-a/dist/server.js";
const skills = loadProductASkills(
    fileURLToPath(new URL("../../mcp/product-a/skills/", import.meta.url)),
);
const tools = loadConfiguredTools(
    fileURLToPath(new URL("../../mcp/product-a/tools/", import.meta.url)),
);
const server = createProductAMcpServer({ tools, skills });
try {
    console.log(
        JSON.stringify({ catalogDigest: skills.digest, catalog: JSON.parse(skills.text) }, null, 2),
    );
} finally {
    await server.close();
}
