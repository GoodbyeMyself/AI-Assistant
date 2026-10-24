import assert from "node:assert/strict";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {Client,InMemoryTransport} from "@modelcontextprotocol/client";
process.env.PRODUCT_A_MCP_TOOLS_DIR=fileURLToPath(new URL("../config/tools/",import.meta.url));
const {createProductAMcpServer}=await import("../dist/index.js");
test("only seven real API tools, no legacy mock tools",async()=>{
 const server=createProductAMcpServer();const client=new Client({name:"test",version:"1"});const [a,b]=InMemoryTransport.createLinkedPair();
 try{await Promise.all([server.connect(b),client.connect(a)]);const {tools}=await client.listTools();assert.deepEqual(tools.map(t=>t.name).sort(),["list_data_sources","get_data_source","list_metadata_tasks","get_metadata_task","get_workbench_overview","list_devices","list_device_collection_tasks"].sort());const denied=await client.callTool({name:"get_workbench_overview",arguments:{}});assert.equal(denied.isError,true);}finally{await client.close();await server.close();}
});
