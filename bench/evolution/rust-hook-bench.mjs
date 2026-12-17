import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { codexPromptHook } from '../../dist/src/gateway/router-skill.js';

const token = 'a'.repeat(64);
const quiet = { jsonrpc: '2.0', id: 1, result: { status: 'ok', action: 'quiet', why: 'no_fit', text: null } };
let scenario = 'quiet';
let received = [];
const server = createServer((req, res) => {
  const chunks = [];
  req.on('data', chunk => chunks.push(chunk));
  req.on('end', () => {
    received.push({ authorization: req.headers.authorization, body: Buffer.concat(chunks).toString('utf8') });
    if (scenario === 'redirect') { res.writeHead(302, { location: '/elsewhere' }); res.end('redirect'); return; }
    if (scenario === 'malformed') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{'); return; }
    if (scenario === 'timeout') { setTimeout(() => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(scenario==="body"?{...quiet,result:{status:"ok",action:"hint",text:"Teste português 🐝"}}:quiet)); }, 9_500); return; }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(scenario==="body"?{...quiet,result:{status:"ok",action:"hint",text:"Teste português 🐝"}}:quiet));
  });
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
if (!address || typeof address === 'string') throw new Error('local_server_failed');

const root = await mkdtemp(join(tmpdir(), 'comb-hook-'));
try {
  const tokenFile = join(root, 'fixture.token');
  await writeFile(tokenFile, `${token}\n`, { mode: 0o600, flag: 'wx' });
  await chmod(tokenFile, 0o600);
  const hook = codexPromptHook('theangry-skills', { url: `http://127.0.0.1:${address.port}/mcp`, tokenFile, nodePath: process.execPath }, join(root, 'generated-hook.mjs'));
  const fetchPath = join(root, 'fetch.mjs');
  await writeFile(fetchPath, hook.script);

const assert=(await import('node:assert/strict')).default
const binary=resolve('dist/src/native/comb-hook-'+process.platform+'-'+process.arch)
const reminder=JSON.parse(hook.script.match(/const reminder = (.*);/)[1])
const arms=['Node','Rust']
const {createHash}=await import('node:crypto')
const {readFileSync}=await import('node:fs')
const sha256=createHash('sha256').update(readFileSync(binary)).digest('hex')
const command=native=>codexPromptHook('theangry-skills',{url:'http://127.0.0.1:'+address.port+'/mcp',tokenFile,nodePath:process.execPath},fetchPath,native).command
const commands={Node:['/bin/sh','-c',command()],Rust:['/bin/sh','-c',command({binary,port:address.port,sha256})]}
async function run(arm,prompt='O que é um SLO? 🐝'){
 const [cmd,...args]=commands[arm]
 const t=performance.now()
 const p=spawn(cmd,args,{cwd:root,env:{HOME:root},stdio:['pipe','pipe','pipe']})
 let out='',err=''
 p.stdout.on('data',x=>out+=x);p.stderr.on('data',x=>err+=x)
 p.stdin.end(JSON.stringify({hook_event_name:'UserPromptSubmit',session_id:'fixture-🐝',prompt}))
 const [code]=await once(p,'close')
 assert.equal(code,0,err.slice(0,200))
 return {ms:performance.now()-t,text:out.trim()?JSON.parse(out).hookSpecificOutput.additionalContext:''}
}
for(const [kind,want] of [['quiet',''],['body','Teste português 🐝'],['malformed',reminder],['redirect',reminder],['timeout',reminder]]){
 scenario=kind;received=[]
 const results=await Promise.all(arms.map(a=>run(a)))
 for(const r of results)assert.equal(r.text,want)
 assert.equal(received.length,2)
 for(const x of received){assert.equal(x.authorization,'Bearer '+token);assert.deepEqual(JSON.parse(x.body),JSON.parse(received[0].body))}
 console.log(kind,'equivalent')
}
scenario='quiet';received=[]
for(const a of arms)assert.equal((await run(a,'[$demo](/tmp/demo/SKILL.md)')).text,'')
await chmod(tokenFile,0o644)
for(const a of arms)assert.equal((await run(a)).text,reminder)
assert.equal(received.length,0);await chmod(tokenFile,0o600)
const series={Node:[],Rust:[]}
for(let i=0;i<30;i++){
 const order=[...arms]
 if(i%2)order.reverse()
 for(const a of order){const r=await run(a);assert.equal(r.text,'');series[a].push(r.ms)}
}
assert.equal(received.length,60)
for(const a of arms){
 const s=series[a].sort((a,b)=>a-b)
 console.log(a,JSON.stringify({n:s.length,median:(s[14]+s[15])/2,p95:s[28]}))
}
}finally{server.close();await rm(root,{recursive:true,force:true})}
