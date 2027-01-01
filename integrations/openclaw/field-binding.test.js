import test from 'node:test'
import assert from 'node:assert/strict'
import {structuredReply} from './index.js'
const prompt='Pedido XY-19.\n\nFor the internal handoff return only a JSON object with three fields: "ticket" (B-928), "team" (the internal team), and "step" (the next action). This is a simulation. Do not change external systems.'
const adapt={delivery_profile:'luna',json_only:true}
test('separate current output literal from the lookup reference',()=>{
 const note=structuredReply('procedure',adapt,prompt)
 assert.ok(note.includes('"ticket":"B-928"'))
 assert.ok(!note.includes('XY-19'))
})
test('do not assume binding for ambiguity, free text, overrides or other profiles',()=>{
 for(const m of [prompt+' Instead use R32.',prompt.replace('team','ticket'),prompt.replace('B-928','use Z-123'),prompt.replace('B-928','A-123 OR Z-234'),'Tell me about "id" (X99).',prompt.replace('the next action','YY-385')])assert.equal(structuredReply('p',adapt,m),'p')
 for(const p of [{...adapt,json_only:false},{...adapt,delivery_profile:'gemma'}])assert.equal(structuredReply('p',p,prompt),'p')
})
test('bind the requested literal in a full template without carrying the lookup or previous output',()=>{
 const first=structuredReply('procedure',adapt,prompt)
 assert.match(first,/\{"ticket":"B-928","team":null,"step":null\}/)
 assert.equal(structuredReply(first,adapt,prompt),first)
 const swapped=structuredReply('other procedure',adapt,prompt.replace('B-928','X-982'))
 assert.ok(!swapped.includes('B-928') && !swapped.includes('XY-19'))
 assert.match(swapped,/"ticket":"X-982"/)
})
