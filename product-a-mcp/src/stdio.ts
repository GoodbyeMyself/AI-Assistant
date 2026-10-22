import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { createProductAMcpServer } from "./server.js";

void serveStdio(() => createProductAMcpServer());
