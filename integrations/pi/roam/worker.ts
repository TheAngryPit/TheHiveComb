import { defineFacet } from '@earendil-works/pi-roam/v1';
import { defineExtension, GenerationTask, hook } from '@earendil-works/pi-roam/v1/worker';
import { HarnessPlugins } from '@earendil-works/pi-roam/v1/worker/harness';
import { beforeRequest } from './hook.mjs';
import { combPlugin } from './plugin.ts';

export default defineFacet((_host,self) => {
  self.contribute(HarnessPlugins,[defineExtension({
    name:combPlugin.id('preload'),hooks:[hook(GenerationTask,{beforeRequest})],
  })]);
});
