import {base} from './fixture.mjs';
import {join} from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
const {codexPromptHook,claudePluginFiles} = await import(pathToFileURL(join(base,'dist/src/gateway/router-skill.js')));
export function runChild(f,command,args,input,extra={}) {
  return new Promise((ok,fail)=>{
    const child=spawn(command,args,{cwd:f.home,env:{HOME:f.home,PATH:process.env.PATH??'/usr/bin:/bin',LANG:'en_US.UTF-8',...extra},stdio:['pipe','pipe','pipe']});
    let stdout='',stderr='';const timer=setTimeout(()=>child.kill('SIGKILL'),15000);
    child.stdout.on('data',v=>stdout+=v);child.stderr.on('data',v=>stderr+=v);child.on('error',fail);
    child.stdin.on('error',e=>{if(e.code!=='EPIPE')fail(e)});child.stdin.end(input);
    child.on('close',(code,signal)=>{clearTimeout(timer);if(code!==0)fail(new Error(`child failed ${code} ${signal}: ${stderr}`));else ok(stdout)});
  });
}
export function hookScript(f,host,url,tokenFile) {
 const hook={url,tokenFile,nodePath:process.execPath};
 if(host==='codex')return codexPromptHook('theangry-skills',hook,join(f.home,'unused-codex-hook.mjs')).script;
 return claudePluginFiles({mcpName:'theangry-skills',serveCommand:'fixture'},hook).find(x=>x.path==='hooks/hint.mjs').content;
}
