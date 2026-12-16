import { createHash } from 'node:crypto';

// One instance per authorized view. Store decisions, never skill bodies.
export function decisionCache(now = Date.now) {
  const entries = new Map();
  function key(scope, body) {
    return createHash('sha256').update(JSON.stringify([scope, body])).digest('hex');
  }
  return {
    lookup(scope, body) {
      const entry = entries.get(key(scope, body));
      return entry && now() >= entry.at && now() - entry.at < 60000 ? entry.value : undefined;
    },
    remember(scope, body, value) {
      const id = key(scope, body);
      entries.delete(id);
      if (entries.size >= 128) entries.delete(entries.keys().next().value);
      entries.set(id, { at: now(), value });
    },
    clear() { entries.clear(); },
  };
}
