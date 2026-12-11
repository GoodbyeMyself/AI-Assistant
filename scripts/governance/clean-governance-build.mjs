// Invoked by the user-owned build command; remove obsolete files after source moves.
import { rmSync } from "node:fs";
rmSync(new URL("../../mcp/governance/dist/", import.meta.url), { recursive: true, force: true });
