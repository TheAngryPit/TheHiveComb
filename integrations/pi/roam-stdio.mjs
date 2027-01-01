import { constants, openSync, fstatSync, readFileSync, closeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StringDecoder } from 'node:string_decoder';

const credentialPath = join(dirname(fileURLToPath(import.meta.url)), 'thehivecomb-connection.json');
const maxBytes = 1024 * 1024;
const maxResponse = 4 * 1024 * 1024;
const methods = new Set(['initialize', 'ping', 'tools/list', 'tools/call', 'resources/list',
  'resources/templates/list', 'resources/read', 'server/discover', 'skills/list', 'skills/get',
  'theangryskills/library', 'theangryskills/hint', 'theangryskills/hint_record',
  'theangryskills/run_finished', 'theangryskills/skill_changed', 'theangryskills/skill_read']);

function connection() {
  const fd = openSync(credentialPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || typeof process.getuid !== 'function' || stat.uid !== process.getuid()
      || (stat.mode & 0o777) !== 0o600 || stat.nlink !== 1 || stat.size > 16384) throw Error('connection');
    const entry = JSON.parse(readFileSync(fd, 'utf8'));
    const url = new URL(entry.url);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.pathname !== '/mcp'
      || !url.port || url.username || url.password || url.search || url.hash
      || typeof entry.token !== 'string' || !/^[^\s\x00-\x1f\x7f]{1,4096}$/.test(entry.token)) throw Error('connection');
    return { url: url.href, token: entry.token };
  } finally { closeSync(fd); }
}

const reply = value => process.stdout.write(JSON.stringify(value) + '\n');
const failure = (id, code, message) => reply({ jsonrpc: '2.0', id, error: { code, message } });

async function dispatch(line) {
  let message;
  try { message = JSON.parse(line); } catch { failure(null, -32700, 'Parse error'); return; }
  if (!message || typeof message !== 'object' || Array.isArray(message) || message.jsonrpc !== '2.0'
    || typeof message.method !== 'string' || ('id' in message && message.id !== null
      && typeof message.id !== 'string' && !(typeof message.id === 'number' && Number.isSafeInteger(message.id)))) {
    failure(null, -32600, 'Invalid request'); return;
  }
  const hasId = Object.hasOwn(message, 'id');
  if (!hasId && message.method !== 'notifications/initialized') return;
  if (hasId && !methods.has(message.method)) { failure(message.id, -32601, 'Method not found'); return; }
  try {
    const { url, token } = connection();
    const response = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { 'content-type': 'application/json', accept: 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify(message) });
    if (!hasId) {
      if (response.status !== 202) throw Error('notification');
      return;
    }
    if ((response.status !== 200 && response.status !== 404) || !response.body
      || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) throw Error('response');
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > maxResponse) throw Error('response');
      chunks.push(chunk);
    }
    const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!result || result.jsonrpc !== '2.0' || result.id !== message.id
      || (!Object.hasOwn(result, 'result') && !Object.hasOwn(result, 'error'))) throw Error('response');
    reply(result);
  } catch {
    if (hasId) failure(message.id, -32000, 'TheHiveComb gateway unavailable');
    else process.exitCode = 1;
  }
}

const decoder = new StringDecoder('utf8');
let pending = '';
try {
  for await (const chunk of process.stdin) {
    pending += decoder.write(chunk);
    if (Buffer.byteLength(pending) > maxBytes) throw Error('request too large');
    let end;
    while ((end = pending.indexOf('\n')) !== -1) {
      const line = pending.slice(0, end).trim();
      pending = pending.slice(end + 1);
      if (line) await dispatch(line);
    }
  }
  pending += decoder.end();
  if (pending.trim()) await dispatch(pending.trim());
} catch {
  process.exitCode = 1;
}
