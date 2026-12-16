import { buildPreloadRequest } from '../../dist/src/gateway/preload.js';

export function compactRequest(message, skills) {
  const request = buildPreloadRequest(message, skills);
  for (const q of [request.questions.pick_a, request.questions.pick_b]) {
    q.criteria = Object.fromEntries(Object.keys(q.criteria).map(name => [name, name]));
  }
  return request;
}
