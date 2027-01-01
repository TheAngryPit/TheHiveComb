import type { GenerationHooks } from '@earendil-works/pi-roam/v1/worker';
export function createHook(scope: () => {session:string, main:string} | undefined): GenerationHooks['beforeRequest'];
