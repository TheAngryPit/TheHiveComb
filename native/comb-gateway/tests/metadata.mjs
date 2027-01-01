import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { base } from "./fixture.mjs";
const mod = name => import(pathToFileURL(join(base, "dist/src", name+".js")));
const { handleVaultMcp, supportedProtocols, allProtocols, vaultInstructions } = await mod("vault/mcp");
const { modernProtocol, versionKey, freshness, serverDiscover } = await mod("vault/mcp-skills");
const { categories, unclassified } = await mod("vault/categories");
const { version } = await mod("version");
const { vaultLabel, vaultSchema } = await mod("vault/skills");
const { result: { tools }} = await handleVaultMcp({jsonrpc:"2.0",method:"tools/list",id:1});
const line = (name,val) => {
  const txt=typeof val==="string"?val:JSON.stringify(val);
  if(txt.includes('"###'))throw Error("unsupported raw string");
  return "priv fn "+name+'() -> str { r###"'+txt+'"### }';
};
const objectFields = obj => JSON.stringify(obj).slice(1,-1);
const {buildPreloadRequest}=await mod("gateway/preload");
const {questions}=buildPreloadRequest("",[]);
const glossarySource=readFileSync(join(base,"src/gateway/progressive.ts"),"utf8").split("const glossary = new Map(Object.entries({")[1].split("}));")[0];
const glossary=Object.fromEntries(Array.from(glossarySource.matchAll(/([\p{L}]+):'([a-z]+)'/gu),m=>[m[1],m[2]]));
if(Object.keys(glossary).length!==glossarySource.split(":").length-1||!glossary.chave) throw Error("Unexpected glossary format");
const result = ["namespace comb","",
  line("pick_instructions",questions.pick_a.instructions),
  `priv fn any_fits(selective:bool) -> str {
    if selective {return r###"{"type":"noul","instructions":"Is any skill in \`skills\` made for the work that \`request\` asks for?","criteria":{"true":"The request describes a concrete situation and asks how to handle it, what steps to take, or asks the agent to carry out a task, and a skill describes a procedure for that kind of task. This includes questions in any language. Finding a procedure does not authorize performing its actions.","false":"The request asks only for a general fact, definition, explanation, opinion or short text that needs no procedure, or no listed skill is made for the requested work."}}"###}
    r###"${JSON.stringify(questions.any_fits)}"###
}

test "selective fit rubric distinguishes task guidance from general knowledge" {
    let normal=decode(any_fits(false))
    let focused=decode(any_fits(true))
    assert get(js(normal,"criteria"),"true").contains("carry out a task")
    assert get(js(focused,"criteria"),"true").contains("Finding a procedure does not authorize")
    assert get(js(focused,"criteria"),"false").contains("general fact")
}`,
  "priv fn glossary(word:str) -> str { match word {",...Object.entries(glossary).map(([pt,en])=>'    "' + pt + '" => "' + en + '",'),
  '    _ => ""',"} }",
  ...Object.entries({tools_json:tools,version_key:versionKey,modern_version:modernProtocol,supported_versions:allProtocols,
    freshness:objectFields(freshness),discover_fields:objectFields(serverDiscover),vault_label:objectFields(vaultLabel),
    vault_schema:vaultSchema,vault_instructions:vaultInstructions,server_info:{name:"theangry-skills-gateway",version},
    categories_json: [...categories.map(x=>x.id),unclassified]}).map(([k,v])=>line(k,v)),
  "priv fn supported_version(v:str) -> bool { "+supportedProtocols.map(x=>'v=="'+x+'"').join(" || ")+" }",
  "priv fn category_rules() -> Vec<(str,Vec<str>)> {", "    [",
  ...categories.map(({id,keywords})=>'        ("'+id+'",'+JSON.stringify(keywords)+'),'),
  "    ]","}",""].join("\n");
const file=new URL("../src/wire.blood",import.meta.url);
if(process.argv.includes("--write")) writeFileSync(file,result);
else if (readFileSync(file,"utf8")!==result) throw Error("Run node tests/metadata.mjs --write after reviewing protocol descriptor changes");
