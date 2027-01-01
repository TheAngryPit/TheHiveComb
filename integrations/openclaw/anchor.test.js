import test from 'node:test';
import assert from 'node:assert/strict';
import {anchorReference,currentIdentifiers} from './index.js';
test('only a revalidated current reference receives identifiers at generation',()=>{
 const bind={message:'Question',block:'Guidance',anchor:currentIdentifiers("Project key: X123\nProject owner: Alicia")};
 const history={role:'assistant',content:'Old key X222'};
 const request={role:'user',content:'Guidance\n\nQuestion'};
 const event={payload:{messages:[history,request]},runtime:'embedded',requestKind:'turn'};
 const out=anchorReference(event,bind);
 assert.deepEqual(out.payload.messages[0],history);
 assert.match(out.payload.messages[1].content,/X123/);
 assert.doesNotMatch(out.payload.messages[1].content,/Alicia|X222/);
 assert.equal(request.content,'Guidance\n\nQuestion');
 assert.equal(anchorReference(event,{...bind,message:'Other'}),undefined);
 assert.equal(anchorReference({...event,payload:{messages:[request,history]}},bind),undefined);
 assert.equal(anchorReference({...event,requestKind:'other'},bind),undefined);
});
