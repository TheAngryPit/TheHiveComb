import { scopedConnection } from './binding.mjs';

const MAX_RESPONSE = 4 * 1024 * 1024;

function parameters(operation, args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('Invalid tool request');
  if (operation === 'search') {
    if (Object.keys(args).some(k => k !== 'query' && k !== 'limit') || typeof args.query !== 'string' ||
        !args.query.trim() || args.query.length > 4000 || (args.limit !== undefined &&
        (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > 100))) throw Error('Invalid tool request');
  } else if (operation === 'load') {
    if (Object.keys(args).some(k => k !== 'name' && k !== 'handle') ||
        Boolean(args.name) === Boolean(args.handle) ||
        typeof (args.name || args.handle) !== 'string' || (args.name || args.handle).length > 4096) throw Error('Invalid tool request');
  } else throw Error('Invalid tool request');
  return args;
}

function validConnection(value) {
  try {
    const url = new URL(value.url);
    return url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.pathname === '/mcp' &&
      Boolean(url.port) && !url.username && !url.password && !url.search && !url.hash &&
      typeof value.token === 'string' && /^[!-~]{1,4096}$/.test(value.token) &&
      typeof value.hash === 'string' && Boolean(value.hash);
  } catch { return false; }
}

export function createToolCaller(scope, bind = scopedConnection) {
  return async function call(operation, input, api) {
    const args = parameters(operation,input);
    try {
      const before = bind(scope,api);
      if (!validConnection(before)) throw Error();
      const response = await fetch(before.url, {
        method:'POST', redirect:'error', signal:AbortSignal.timeout(10000),
        headers:{'content-type':'application/json',accept:'application/json',authorization:'Bearer '+before.token},
        body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:operation,arguments:args}}),
      });
      if (!response.ok || !response.body || Number(response.headers.get('content-length')) > MAX_RESPONSE ||
          !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) throw Error();
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > MAX_RESPONSE) throw Error();
        chunks.push(chunk);
      }
      const message = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (message?.jsonrpc !== '2.0' || message.id !== 1 || !message.result ||
          typeof message.result !== 'object' || message.result.isError === true || message.error) throw Error();
      const after = bind(scope,api);
      if (!validConnection(after) || after.hash !== before.hash || after.url !== before.url || after.token !== before.token) throw Error();
      return message.result;
    } catch { throw Error('TheHiveComb skill access unavailable'); }
  };
}
