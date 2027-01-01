import { contribute, defineFacet } from '@earendil-works/pi-roam/v1';
import { defineExtension, GenerationTask, hook, WorkerRuntime } from '@earendil-works/pi-roam/v1/worker';
import { HarnessPlugins, SessionSettings } from '@earendil-works/pi-roam/v1/worker/harness';
import { createHook } from './hook.mjs';
import { combPlugin } from './plugin.ts';

export default defineFacet((host) => {
  contribute(host, combPlugin.id('preload'), self => {
    const runtime = self.registry(WorkerRuntime);
    const settings = self.registry(SessionSettings);
    const beforeRequest = createHook(() => {
      const current = settings.value;
      if (!current?.known || current.ended) return;
      return {session: runtime.value.session, main: current.main};
    });
    self.contribute(HarnessPlugins,[defineExtension({
      name:combPlugin.id('preload'),hooks:[hook(GenerationTask,{beforeRequest})],
    })]);
  });
});
