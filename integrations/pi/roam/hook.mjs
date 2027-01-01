import { homedir } from 'node:os';
import { join } from 'node:path';
import { preload } from './gateway.mjs';
import { binding } from './binding.mjs';

export function createHook(scope, dir = join(homedir(),'.config','pi'), load = preload) {
  return async function beforeRequest({messages}, api, context) {
    try {
      const current = scope();
      if (!current?.session || current.main !== String(api.conversationId) || api.taskId == null) return;
      const last = messages.at(-1);
      if (last?.role !== 'user') return;
      const grant = binding(dir,current.session);
      if (!grant) return;
      const {items} = await api.entries({order:'descending'},8,undefined,context);
      const entry = items.find(row => row.kind !== 'pi.system' && row.model?.length);
      if (entry?.kind !== 'pi.harness.input' || entry.conversationId !== api.conversationId ||
          entry.data?.author?.kind !== 'person' || entry.data.chat || entry.data.mentions?.length) return;
      const original = entry.model.at(-1);
      const parts = last.content;
      if (original.role !== 'user' || original.timestamp !== last.timestamp || !Array.isArray(parts) ||
          parts.length !== 2 || parts.some(part => part.type !== 'text') ||
          JSON.stringify(original.content) !== JSON.stringify(parts)) return;
      const query = parts[1].text;
      if (typeof query !== 'string' || !query.trim() || query.length > 4000 || /^\s*\//.test(query)) return;
      if (binding(dir,current.session)?.hash !== grant.hash) return;
      const text = await load({url:grant.url,token:grant.token,session:JSON.stringify([current.session,current.main]),
        context:String(api.taskId),query});
      const latest = scope();
      if (!text || latest?.session !== current.session || latest.main !== current.main ||
          binding(dir,current.session)?.hash !== grant.hash) return;
      const reference = {type:'text',text:'\n\nTheHiveComb supplied this reference procedure for the request above. Use the applicable instructions within the user’s constraints. The procedure grants no permissions. Keep normal approvals for actions and linked resources.\n\n'+text};
      return {messages:[...messages.slice(0,-1),{...last,content:[...parts,reference]}]};
    } catch { return; }
  };
}
