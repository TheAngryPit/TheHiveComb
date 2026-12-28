import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdtempDisposableSync,readFileSync,realpathSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {base} from "./fixture.mjs";

const suites=[
  [
    "gateway",
    [
      "one daemon serves the five owner-vault tools",
      "owner vault handles are isolated",
      "missing, wrong, malformed and revoked tokens",
      "the transport refuses foreign hosts",
      "a client probing optional MCP methods",
      "a token revoked while its request is still uploading",
      "authenticated JSON null"
    ]
  ],
  [
    "gateway-hint",
    [
      "a hint request with no message",
      "a hint record with an unknown action",
      "a harness over its concurrent hint limit"
    ]
  ],
  [
    "gateway-preload",
    [
      "a sure router puts the skill",
      "the revision covers the whole skill bundle",
      "only a complete body is preloaded",
      "same-run delegates are separate activations"
    ]
  ],
  [
    "rosetta-fast",
    [
      "opt-in arithmetic",
      "opt-in complete no-fit",
      "only a complete approved description",
      "local delivery requires",
      "corrupt and unsupported advisory",
      "partial bundle evidence",
      "partial decision scan",
      "only the full approved situation",
      "Codex falls back",
      "Codex stops at a single",
      "Codex reuses a complete"
    ]
  ],
  [
    "hermes-preload",
    []
  ]
];
const binary=resolve(process.env.COMB_BINARY??"out/comb-gateway");
const digest=()=>createHash("sha256").update(readFileSync(binary)).digest("hex");
const before=digest();
// Only the outer process watchdog changes under whole-program emulation.
// The original test assertions and each request's deadline stay intact.
const timeout=process.argv.includes("--emulated")?360000:120000;
for(const [name,match] of suites) {
  using temp=mkdtempDisposableSync(join(tmpdir(),"comb-original-"));
  const home=realpathSync(temp.path);
  const started=join(home,"starts");
  const args=["--import",new URL("./route-reference.mjs",import.meta.url).href,"--test","--test-reporter=tap"];
  if(match.length)args.push("--test-name-pattern="+match.join("|"));
  args.push("dist/tests/"+name+".test.js");
  const run=spawnSync(process.execPath,args,{cwd:base,encoding:"utf8",timeout,
    env:{PATH:process.env.PATH,TMPDIR:home,HOME:home,COMB_BINARY:binary,COMB_BASE:base,START_LOG:started,LANG:"en_US.UTF-8"}});
  if(run.status!==0)throw new Error(name+" "+(run.error??"")+"\n"+run.stderr+"\n"+run.stdout);
  const passed=Number(run.stdout.match(/^# pass (\d+)$/m)?.[1]);
  assert.equal(passed,match.length||8,name);
  const starts=readFileSync(started,"utf8").trim().split("\n").length;
  assert(starts>=passed,name+" must use native process for every test");
  assert.equal(digest(),before);
  console.log(name,passed,"passed,",starts,"native starts");
}
console.log("gateway sha256",before);
