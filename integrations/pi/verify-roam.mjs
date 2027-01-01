import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const sdk = process.env.ROAM_SDK;
assert.ok(sdk && isAbsolute(sdk), 'Set ROAM_SDK to the installed Pi Roam package directory');
const root = await mkdtemp(join(tmpdir(), 'comb-roam-sdk-'));
const env = { HOME: root, TMPDIR: root, PATH: process.env.PATH };
const here = fileURLToPath(new URL('.', import.meta.url));
const hints = [], received = [];
const query = 'Prioriza os pedidos de apoio.';
const marker = 'SYNTHETIC-ROUTE-712';
const fixture = createServer(async (req,res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  const input = JSON.parse(body);
  if (req.url === '/mcp') {
    assert.equal(req.headers.authorization, 'Bearer synthetic');
    assert.equal(input.method, 'theangryskills/hint');
    hints.push(input.params.message);
    res.writeHead(200, {'content-type':'application/json'});
    return res.end(JSON.stringify({jsonrpc:'2.0', id:input.id,
      result:{status:'ok', action:'hint', why:'preload', text:marker}}));
  }
  assert.equal(req.url, '/v1/responses');
  received.push(body.includes(marker));
  const id = 'resp_' + received.length;
  const item = {id:'msg_' + received.length, type:'message', role:'assistant', status:'completed',
    content:[{type:'output_text',text:'OK',annotations:[]}]};
  const events = [
    {type:'response.created',response:{id}},
    {type:'response.output_item.added',output_index:0,item},
    {type:'response.output_item.done',output_index:0,item},
    {type:'response.completed',response:{id,status:'completed',output:[item],usage:{input_tokens:10,output_tokens:2,total_tokens:12}}},
  ];
  res.writeHead(200,{'content-type':'text/event-stream'});
  for (const event of events) res.write('event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n');
  res.end('data: [DONE]\n\n');
});

let server, ctx;
try {
  Object.assign(process.env,env);
  fixture.listen(0,'127.0.0.1');
  await once(fixture,'listening');
  const endpoint = 'http://127.0.0.1:'+fixture.address().port;
  const dir = join(root,'.config','pi');
  await mkdir(dir,{recursive:true,mode:0o700});
  await writeFile(join(dir,'thehivecomb-connection.json'),JSON.stringify({url:endpoint+'/mcp',token:'synthetic'}),{mode:0o600});
  const dataDir = join(root,'data');
  await mkdir(dataDir);
  const model = {id:'fixture',name:'Fixture',reasoning:true,input:['text'],contextWindow:128000,maxTokens:2048};
  const backend = {baseUrl:endpoint+'/v1',api:'openai-responses',apiKey:'fixture',models:[model]};
  await writeFile(join(dataDir,'models.json'),JSON.stringify({providers:{fixture:backend}}));
  const mod = path => import(pathToFileURL(join(sdk,'dist',path+'.js')).href);
  const [core,testing,api,providers,sessions] = await Promise.all([
    'src/api/v1/index','src/api/v1/testing','src/api/v1/server','plugins/providers/contract','plugins/sessions/contract',
  ].map(mod));
  ctx = core.BACKGROUND_CONTEXT;
  server = await testing.testServer({dataDir,plugins:[join(here,'roam')]},ctx);
  const owner = await testing.owner(server,ctx);
  const make = () => server.host.root(async c => {
    const things = await c.get(api.Things,{});
    const workspace = await things.pi({},c);
    const list = await c.get(core.ThingsList,{workspace,kind:providers.ModelProvider.name,from:''});
    const rows = await core.until(list.list,x => x.rows.some(r => r.name==='fixture'),testing.within('provider',c));
    const provider = rows.rows.find(r => r.name==='fixture').thing;
    const input = {model:{provider,model:'fixture',thinking:'medium'},location:null};
    const made = await api.makeWorkspace(things,sessions.SessionWorkspace,
      {workspace,name:'Test',input,by:{kind:'person',person:owner.person}},c);
    return core.sessionOf(made.workspace);
  },ctx,{principal:owner});
  const [a,b] = [await make(),await make()];
  const send = async session => {
    const count = received.length;
    await server.host.root(async c => {
      const ctl = await c.get(sessions.SessionControl,{session});
      await ctl.send({text:query,author:{kind:'person',person:owner.person,name:owner.name},requestId:core.uuidv7()},c);
    },ctx);
    for (let i=0;i<100;i++) {
      const result = await server.host.root(async c => (await c.get(sessions.SessionControl,{session})).answer({entries:10},c),ctx);
      if (result.state==='idle' && received.length > count && result.answers.at(-1)?.text==='OK') return;
      await new Promise(resolve => setTimeout(resolve,200));
    }
    throw Error('Pi Roam did not complete the test turn');
  };
  execFileSync(process.execPath,[join(here,'roam-grant.mjs'),a],{env});
  await send(a);
  await send(b);
  await unlink(join(dir,'thehivecomb-preload.json'));
  await send(a);
  assert.deepEqual(received,[true,false,false]);
  assert.deepEqual(hints,[query]);
  for (const e of server.errors) console.warn(e.kind,e.error?.kind,e.error?.error?.code);
  console.log('Pi Roam pre-roll, second session isolation and withdrawal passed');
} finally {
  fixture.closeAllConnections();
  fixture.close();
  try { await server?.close(ctx); } finally { await rm(root,{recursive:true,force:true}); }
}
