export function fixtureAnswer(body,spec) {
 const answers={};
 for(const [name,q] of Object.entries(body.questions)) {
  if(q.type==="noul")answers[name]={type:"noul",noul:spec.fit??0.94};
  else if(q.type==="choice") {
   const choice=spec.skill??"issue-triage";
   const probabilities=Object.fromEntries(Object.keys(q.criteria).map(k=>[k,k===choice?(name==="pick_b"?(spec.b??spec.a??0.9):spec.a??0.9):0.01]));
   if(spec.outside)probabilities["not-visible"]=0.99;
   if(spec.partial&&name==="pick_b")delete probabilities[choice];
   answers[name]={type:"choice",choice,probabilities};
  }
 }
 return {answers,model:"jev-1.0.0",usage:{input_tokens:137,output_tokens:9}};
}
