import { contribute, defineFacet, int, obj, opt, str } from '@earendil-works/pi-roam/v1';
import { createMcpResultSchema, defineExtension, GenerationTask, hook, WorkerRuntime } from '@earendil-works/pi-roam/v1/worker';
import { answered, defineTool, HarnessPlugins, SessionSettings } from '@earendil-works/pi-roam/v1/worker/harness';
import { createHook } from './hook.mjs';
import { scopedConnection } from './binding.mjs';
import { createToolCaller } from './tools.mjs';
import { combPlugin } from './plugin.ts';

export default defineFacet((host) => {
  contribute(host, combPlugin.id('preload'), self => {
    const runtime = self.registry(WorkerRuntime);
    const settings = self.registry(SessionSettings);
    const scope = () => {
      const current = settings.value;
      if (!current?.known || current.ended) return;
      return {session: runtime.value.session, main: current.main};
    };
    const beforeRequest = createHook(scope);
    const call = createToolCaller(scope);
    const tools = [
      defineTool({name:'comb_search', scope:'main', description:'Search the authorized skill vault.',
        parameters:obj({query:str({min:1,max:4000}),limit:opt(int({min:1,max:100}))}), structuredOutputSchema:createMcpResultSchema(undefined),
        execute:async (args,api) => answered(await call('search',args,api))}),
      defineTool({name:'comb_load', scope:'main', description:'Load an authorized skill by name or search handle.',
        parameters:obj({name:opt(str({min:1,max:4096})),handle:opt(str({min:1,max:4096}))}), structuredOutputSchema:createMcpResultSchema(undefined),
        execute:async (args,api) => answered(await call('load',args,api))}),
    ];
    const enabled = scopedConnection(() => ({session:runtime.value.session,main:'0'}),{conversationId:0});
    self.contribute(HarnessPlugins,[defineExtension({
      name:combPlugin.id('preload'),tools:enabled ? tools : [],hooks:[hook(GenerationTask,{beforeRequest})],
    })]);
  });
});
