import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, statSync, existsSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { fileURLToPath,pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const {McpClient,StdioTransport,StreamableHttpTransport} = await import(pathToFileURL(process.env.ROAM_MCP));
const cli=process.env.COMB_BIN, pi=process.env.PI_BIN;
assert(cli && pi);
const local=createServer().listen(0,'127.0.0.1');
await once(local,'listening');
const port=String(local.address().port);
await new Promise(r=>local.close(r));
const home=mkdtempSync(join(tmpdir(),'comb-pi-'));
const g=join(home,'gateway'), vault=join(home,'vault');
const opts={cwd:home,env:{PATH:process.env.PATH,HOME:home,TMPDIR:home,COMB_BIN:cli,COMB_GATEWAY_DIR:g,COMB_PORT:port,COMB_VAULT:vault}};
const connect=(host,op)=>execFileSync(process.execPath,[fileURLToPath(new URL('connect.mjs',import.meta.url)),host,op],{...opts,stdio:'pipe',timeout:10000});
const clients=[];
let server;
try{
  mkdirSync(join(vault,'meeting-checklist'),{recursive:true});
  writeFileSync(join(vault,'meeting-checklist/SKILL.md'),'---\nname: meeting-checklist\ndescription: Meeting checklist for owners\n---\nDecisions into actions\n');
  server=spawn(cli,['v2','gateway','serve','--gateway-dir',g,'--port',port,'--json'],opts);
  await new Promise((ok,fail)=>{
    const timer=setTimeout(()=>fail(Error('Gateway timeout')),6000);
    timer.unref();
    server.once('exit',()=>fail(Error('Gateway exited')));
    server.stdout.on('data',d=>{if(d.toString().includes('gateway_started')){clearTimeout(timer);ok()}});
  });
  for(const host of ['pi','pi-roam']){
    connect(host,'install');
    assert.throws(()=>connect(host,'install'));
    const path=join(home,host==='pi'?'.pi/agent':'.config/pi','mcp.json');
    assert.equal(statSync(path).mode & 511,384);
    const raw=readFileSync(path,'utf8');
    writeFileSync(path,raw.replace('thehivecomb','modified'));
    assert.throws(()=>connect(host,'remove'));
    writeFileSync(path,raw);
    if(host==='pi'){
      const ext=join(home,'.pi/agent/extensions/thehivecomb-preload.mjs');
      assert.equal(statSync(ext).mode & 511,384);
      const saved=readFileSync(ext);
      writeFileSync(ext,'changed');
      assert.throws(()=>connect(host,'remove'));
      assert.throws(()=>connect(host,'rollback-preload'));
      assert.throws(()=>connect(host,'upgrade'));
      writeFileSync(ext,saved);
      connect(host,'rollback-preload');
      assert.equal(existsSync(ext),false);
      assert(existsSync(path));
      writeFileSync(ext,'foreign');
      assert.throws(()=>connect(host,'upgrade'));
      assert.equal(readFileSync(ext,'utf8'),'foreign');
      rmSync(ext);
      connect(host,'upgrade');
      connect(host,'upgrade');
      assert.deepEqual(readFileSync(ext),saved);
      const list=execFileSync(pi,['mcp','list','--json'],{...opts,timeout:15000}).toString();
      assert(list.includes('thehivecomb'));
      console.log('Pi CLI recognized server');
    }
    const endpoint=JSON.parse(raw).mcpServers.thehivecomb;
    if(host==='pi-roam'){
      assert.equal(endpoint.command,process.execPath);
      assert.equal(endpoint.args.length,1);
      assert(!raw.includes('Bearer ') && !('headers' in endpoint));
    }
    const client=new McpClient({name:'checks',version:'1.0.0'});
    clients.push(client);
    await client.connect(host==='pi-roam'
      ? new StdioTransport({...endpoint,inheritEnv:false,env:opts.env,cwd:home})
      : new StreamableHttpTransport(endpoint));
    const tools=await client.listTools();
    assert(tools.some(t=>t.name==='load'));
    const query=await client.callTool('search',{query:'meeting'});
    const matches=query.structuredContent.candidates;
    assert.equal(matches.length,1);
    const loaded=await client.callTool('load',{handle:matches[0].handle});
    assert(JSON.stringify(loaded).includes('Decisions into actions'));
    console.log(host,'search, load, file protection passed');
  }
  connect('pi','remove');
  assert.equal(existsSync(join(home,'.pi/agent/extensions/thehivecomb-preload.mjs')),false);
  try {
    const response=await clients[0].callTool('load',{name:'meeting-checklist'});
    assert(response.isError && !JSON.stringify(response).includes('Decisions into actions'));
  } catch(e) {assert.match(e.message,/401|403|unauthorized|requires authentication|revoked/i)}
  assert(JSON.stringify(await clients[1].callTool('load',{name:'meeting-checklist'})).includes('Decisions into actions'));
  connect('pi-roam','remove');
  console.log('Revocation isolated, other enrollment still reads');
}finally{
  for(const c of clients) await c.close().catch(()=>{});
  if(server?.pid && server.exitCode===null){const exit=once(server,'exit');server.kill();await exit}
  rmSync(home,{recursive:true,force:true});
}
