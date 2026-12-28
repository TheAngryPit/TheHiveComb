import assert from 'node:assert/strict';
import {createFixture,rpc,view} from './fixture.mjs';
const size=Number(process.argv[2]||311);
const bins=process.argv.slice(3);
const lines=Number(process.env.COMB_EXTRA_LINES??0);
assert(bins.length>=2);
using f=createFixture();
const names=Array.from({length:size},(_,i)=>'item-'+String(i).padStart(5,'0'));
for(const n of names)f.add(n,'Local audit for project '+n+' – alteração, Prüfung.','Only inspect the authorized ledger. '+n+'\nCheck the workspace and verify the evidence.'.repeat(lines));
const apps=[];
const rows=[];
const small={only:names.slice(0,16)};
const filtered={only:names.slice(0,Math.floor(size*.8)),except:names.filter((_,i)=>i%3===0)};
const full=['full',{}], compact=['names',{}];
try {
  for(const [i,b] of bins.entries()){
    process.env.COMB_BINARY=b;
    const app=await f.instance('blood','app'+i);
    apps.push(app);
    await app.start();
  }
  for (const [mix,sequence,count] of [['mixed',[compact,['filtered',filtered],['narrow',small],full],36],['repeat',[full],120],['alternate',[['left',{only:names.slice(0,size-1)}],['right',{only:names.slice(1)}]],24]]){
    for(let i=-4;i<count;i++)for(const [kind,filter] of sequence){
      let reference;
      for(let j=0;j<bins.length;j++){
        const k=(i+bins.length*4+j)%bins.length;
        const params={_meta:{[view]:filter}};
        if(kind!=='full'&&mix==='mixed')params.projection='names';
        const msg=rpc('theangryskills/library',params);
        let text;
        const start=performance.now();
        const response=await apps[k].request(msg,{inspectText:x=>text=x});
        const ms=performance.now()-start;
        assert.equal(response.code,200);
        const result=response.json.result;
        assert.equal(result.status,'ok');
        if(!params.projection){
          assert.equal(result.skills.length,filter.only?.length??size);
          reference??=text;
          assert.equal(text===reference,true,'catalog response differs');
        }
        if(i>=0)rows.push({mix,kind,k,ms,bytes:Buffer.byteLength(text)});
      }
    }
  }
  console.log(JSON.stringify({bins,size,lines,rows}));
}finally{for(const app of apps)await app.stop()}
