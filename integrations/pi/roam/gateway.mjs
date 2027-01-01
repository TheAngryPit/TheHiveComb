import { request } from 'node:http';
import { createHmac } from 'node:crypto';

export async function preload({ url, token, session, context = session, query, signal }) {
  try {
    const endpoint = new URL(url);
    if (endpoint.protocol !== 'http:' || endpoint.hostname !== '127.0.0.1' || endpoint.pathname !== '/mcp'
      || !endpoint.port || endpoint.username || endpoint.password || endpoint.search || endpoint.hash
      || typeof token !== 'string' || !/^[^\s\x00-\x1f\x7f]{1,4096}$/.test(token)
      || typeof session !== 'string' || !session || session.length > 256
      || typeof context !== 'string' || !context || context.length > 256
      || typeof query !== 'string' || !query.trim() || query.length > 4000 || /^\s*\//.test(query)) return;
    const digest = (label, value) => createHmac('sha256', token).update(JSON.stringify([label, value])).digest('hex');
    const timeout = AbortSignal.timeout(5000);
    const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    requestSignal.throwIfAborted();
    const response = await new Promise((resolve,reject) => {
      const req = request(endpoint, {
        method: 'POST', signal: requestSignal,
        headers: { 'content-type': 'application/json', accept: 'application/json', authorization: 'Bearer ' + token },
      },resolve);
      req.on('error',reject);
      req.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'theangryskills/hint', params: {
        trigger: 'user', preload: 'only', message: query,
        _meta: { 'theangryskills/view': { model_invocable: true } },
        session_id: digest('session', session), context_id: digest('context', [session, context]),
      } }));
    });
    if (response.statusCode !== 200 || Number(response.headers['content-length']) > 65536
      || !/^application\/json(?:\s*;|$)/i.test(response.headers['content-type'] || '')) {
      response.destroy();
      return;
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response) {
      size += chunk.length;
      if (size > 65536) return;
      chunks.push(chunk);
    }
    const message = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const result = message?.result;
    if (message?.jsonrpc !== '2.0' || message.id !== 1 || result?.status !== 'ok' || result.action !== 'hint'
      || result.why !== 'preload' || typeof result.text !== 'string' || !result.text.trim() || result.text.length > 32000) return;
    return result.text;
  } catch { return; }
}
