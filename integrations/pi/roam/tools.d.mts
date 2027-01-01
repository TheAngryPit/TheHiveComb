import type { JsonValue } from '@earendil-works/pi-roam/v1';
export function createToolCaller(scope: () => {session:string, main:string} | undefined):
  (operation: string, input: object, api: {conversationId: unknown}) => Promise<JsonValue>;
