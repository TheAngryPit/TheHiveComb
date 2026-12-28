import {registerHooks} from "node:module";
import {join} from "node:path";
import {pathToFileURL} from "node:url";

const base=pathToFileURL(join(process.env.COMB_BASE,"dist","tests")+"/");
const fixture=new URL("./reference-daemon.mjs",import.meta.url).href;
const routes=new Map([
  ["gateway.test.js",["./fixtures/gateway.js"]],
  ["gateway-hint.test.js",["../src/gateway/server.js"]],
  ["gateway-preload.test.js",["./fixtures/gateway.js"]],
  ["fixtures/preload-env.js",["../../src/gateway/server.js","./gateway.js"]],
  ["rosetta-fast.test.js",["../src/gateway/preload.js"]]
].map(([file,imports])=>[new URL(file,base).href,imports]));
registerHooks({resolve(specifier,context,next) {
  if(routes.get(context.parentURL)?.includes(specifier))return {url:fixture,shortCircuit:true};
  return next(specifier,context);
}});
