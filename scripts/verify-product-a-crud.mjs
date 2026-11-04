// Local, explicitly invoked acceptance only. Credentials remain in memory and are sent to Docker on stdin.
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

/** 提供env文件。 */
const envFile = (file) =>
    Object.fromEntries(
        readFileSync(file, "utf8")
            .split(/\r?\n/)
            .filter((line) => /^[A-Z_]+=/.test(line))
            .map((line) => {
                const i = line.indexOf("=");
                return [line.slice(0, i), line.slice(i + 1).trim()];
            }),
    );
const business = envFile(
    resolve(
        process.env.PRODUCT_A_ENV_FILE ?? "../Deep-Agents-AI-Assistant-Demo/product-a/deploy/.env",
    ),
);
const platform = envFile(
    resolve(process.env.PLATFORM_ENV_FILE ?? "../Deep-Agents-AI-Assistant/deploy/.env.local"),
);

/** 编码当前状态。 */
const encode = (data) => Buffer.from(JSON.stringify(data)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const unsigned =
    encode({ alg: "HS512", typ: "JWT" }) +
    "." +
    encode({ sub: "admin", role: "ADMIN", iat: now, exp: now + 600 });
const token =
    unsigned +
    "." +
    createHmac("sha512", business.AUTH_CENTER_JWT_SECRET).update(unsigned).digest("base64url");
const program = `
import assert from 'node:assert/strict';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {connectApprovedHttpMcp} from '@assistant/mcp-client-runtime';
const token=${JSON.stringify(token)}, secret=${JSON.stringify(platform.MCP_DELEGATION_SECRET)};
function canonical(value){if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';if(value!==null&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';return JSON.stringify(value);}
const digest=value=>createHash('sha256').update(canonical(value)).digest('hex');
const connection=await connectApprovedHttpMcp({endpoint:'http://product-a-mcp:3101/mcp',allowedHosts:['product-a-mcp:3101'],localDemoHttp:true},async()=>token);
let definitions;
async function call(name,args={},key=randomUUID()){const tool=definitions.find(x=>x.name===name);assert.ok(tool,name);let meta;if(tool.annotations.readOnlyHint!==true){const payload={key:digest(key),tool:name,inputDigest:digest(args),tokenDigest:digest(token),expires:Date.now()+60000};meta={'com.deep-agents.platform/write-approval':{...payload,signature:createHmac('sha256',secret).update(canonical(payload)).digest('hex')}};}const result=await connection.client.callTool({name,arguments:args,...(meta?{_meta:meta}:{})},{toolDefinition:tool});if(result.isError)throw Error(name+' returned MCP execution error');return result.structuredContent;}
const created=[];const prefix='MCP验收-'+Date.now();
try{
 definitions=(await connection.client.listTools()).tools;assert.equal(definitions.length,22);
 const denied=await connection.client.callTool({name:'create_data_source',arguments:{name:prefix,type:'DATABASE'}},{toolDefinition:definitions.find(x=>x.name==='create_data_source')});assert.equal(denied.isError,true);console.log('unsigned write denied PASS');
 const sourceInput={name:prefix,type:'DATABASE',description:'MCP真实接口验收'};const source=await call('create_data_source',sourceInput,'source-create-'+prefix);created.push(['data_source',source.id]);assert.equal((await call('create_data_source',sourceInput,'source-create-'+prefix)).id,source.id);console.log('persistent create receipt replay PASS');
 const device=await call('create_device',{deviceCode:prefix,deviceName:prefix,deviceType:'SENSOR',protocolType:'MQTT',onlineStatus:'OFFLINE',status:'ENABLED',enabled:true});created.push(['device',device.id]);
 const meta=await call('create_metadata_task',{taskName:prefix,dataSourceId:source.id,strategy:'FULL',scope:'SCHEMA',scheduleType:'MANUAL',enabled:true});created.push(['metadata_task',meta.id]);
 const task=await call('create_device_collection_task',{taskName:prefix,deviceId:device.id,collectionType:'POLLING',scheduleType:'POLLING',pollIntervalSeconds:60,enabled:true});created.push(['device_collection_task',task.id]);
 for(const [name,id] of created){assert.equal((await call('get_'+name,{id})).id,id);assert.equal((await call('update_'+name,{id,description:'MCP部分更新验收'})).id,id);console.log(name+' create/read/partial-update PASS');}
 for(const name of ['list_data_sources','list_devices','list_metadata_tasks','list_device_collection_tasks']){assert.ok((await call(name)).items.length>=1);console.log(name+' PASS');}
 assert.ok((await call('get_workbench_overview')).totalDataSources>=1);assert.ok((await call('get_telemetry_overview')).totalTelemetryRecords>=0);console.log('real workbench and telemetry overview PASS');
}finally{for(const [name,id] of created.reverse()){await call('delete_'+name,{id});const missing=await connection.client.callTool({name:'get_'+name,arguments:{id}},{toolDefinition:definitions.find(x=>x.name==='get_'+name)});assert.equal(missing.isError,true);console.log(name+' delete and not-found PASS');}await connection.close();}
`;
const result = spawnSync(
    "docker",
    ["exec", "-i", "assistant-agents-agent-server-1", "node", "--input-type=module"],
    { input: program, encoding: "utf8", maxBuffer: 1024 * 1024 },
);
process.stdout.write(result.stdout ?? "");
if (result.status !== 0) {
    console.error(
        (result.stderr ?? "")
            .replaceAll(token, "[redacted]")
            .replaceAll(platform.MCP_DELEGATION_SECRET, "[redacted]")
            .replaceAll(business.AUTH_CENTER_JWT_SECRET, "[redacted]"),
    );
    console.error("Real MCP CRUD acceptance failed; credentials redacted.");
    process.exitCode = 1;
}
