import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { createProductBMcpServer } from "./server.js";

void serveStdio(() => createProductBMcpServer());
