import {readFileSync} from 'node:fs'
import {decisionCache} from './reuse.mjs'
import {percentile} from './lib.mjs'
import {cp,rename,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {withGateway} from '../../dist/tests/fixtures/preload-env.js'
import {buildPreloadRequest} from '../../dist/src/gateway/preload.js'
import {compactRequest} from './compact.mjs'
import {loadLibrary,loadSuite} from './lib.mjs'
import plugin from '../../integrations/openclaw/index.js'
const {dir,tasks}=loadSuite('test')
const {skills,vault}=await loadLibrary(dir)
assert.equal(tasks.length,81);assert.equal(skills.length,80)
const templates={v4:buildPreloadRequest('',skills),compact:compactRequest('',skills)}
import { BranchIndex, detailSet, progressiveRequest } from './branches.mjs'
const categories=new Map(vault.all().map(s=>[s.name,s.category.category]))
const index=new BranchIndex()
index.sync(skills.map(s=>({...s,category:categories.get(s.name)})))
const records=new Map(readFileSync(process.argv[2],'utf8').trim().split('\n').map(l=>JSON.parse(l)).filter(r=>r.arm==='progressive').map(r=>[r.id,r]))
assert.equal(records.size,81)
const scope='openclaw-public-v2'
const results={cold:[],repeat:[]}
const original=globalThis.fetch
try{
for(let offset=0;offset<81;offset+=15)await withGateway({answer:{},preload:true,before:async({vault})=>{
 await rename(vault,vault+'-fixture');await cp(join(dir,'skills'),vault,{recursive:true})
}},async env=>{
 const tokenFile=join(env.gatewayDir,'test-token')
 await writeFile(tokenFile,env.tokens.openclaw,{mode:0o600})
 const hooks={}
 plugin.register({pluginConfig:{gatewayUrl:'http://127.0.0.1:'+env.port+'/mcp',tokenFile,vaultRoot:env.vault,preload:true,hintSource:'gateway'},logger:{info(){},warn(){}},runtime:{},registerTool(){},on(name,fn){hooks[name]=fn}})
 const cache=decisionCache()
 let task,arm,row,sent,body
 globalThis.fetch=async(url,options)=>{
  if(String(url)===env.model.url+'/v1/systemone'){
   if(sent)return new Response('',{status:503})
   sent=true
   const payload=JSON.parse(options.body)
   assert.deepEqual(payload.state, {...templates.v4.state,request:task.prompt})
   assert.deepEqual(payload.questions,templates.v4.questions)
   body=options.body
   row=cache.lookup(scope,body)
   assert.equal(Boolean(row),arm==='repeat' && Boolean(task.target))
   if(!row){
     const request=progressiveRequest(compactRequest(task.prompt,skills),detailSet(index,task.prompt))
     row=records.get(task.id)
     assert.equal(Buffer.byteLength(JSON.stringify({...request,model:'jev-latest'})),row.bytes)
   }
   const {a,b,fit,model}=row
   const choice=probabilities=>({type:'choice',choice:Object.keys(probabilities).sort((x,y)=>probabilities[y]-probabilities[x])[0],probabilities})
   return Response.json({model,answers:{pick_a:choice(a),pick_b:choice(b),any_fits:{type:'noul',noul:fit}}})
  }
  assert.equal(String(url),'http://127.0.0.1:'+env.port+'/mcp')
  return original(url,options)
 }
 for(let i=offset;i<Math.min(offset+15,81);i++){
  task=tasks[i]
  for(arm of ['cold','repeat']){
   const runId=arm+task.id
   row=null;sent=false
   const start=performance.now()
   const result=await hooks.before_prompt_build({prompt:task.prompt,currentUserMessage:task.prompt,messages:[{role:'user',content:task.prompt}]},{agentId:'benchmark',sessionId:runId,runId})
   const hookMs=performance.now()-start
   assert.ok(row?.a&&row.b&&Number.isFinite(row.fit),JSON.stringify({id:task.id,status:row?.status}))
   const text=result?.prependContext??''
   const delivered=task.target?text.includes(readFileSync(join(dir,'skills',task.target,'SKILL.md'),'utf8')):text===''
   assert.ok(delivered,task.id)
   if(task.target){
     results[arm].push(hookMs)
     if(arm==='cold')cache.remember(scope,body,{a:row.a,b:row.b,fit:row.fit,model:row.model})
   }
  }
 }
 globalThis.fetch=original
})
}finally{globalThis.fetch=original}
for(const [arm,times] of Object.entries(results)){
 assert.equal(times.length,60)
 console.log(JSON.stringify({arm,count:times.length,p50:percentile(times,.5),p95:percentile(times,.95),under20:times.filter(t=>t<20).length}))
}
