import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';


export function privateFile(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o600 ||
        stat.nlink !== 1 || stat.size > 16384) throw Error('Invalid private file');
    return readFileSync(fd);
  } finally { closeSync(fd); }
}

const config = () => join(homedir(),'.config','pi');
const stat = path => lstatSync(path,{throwIfNoEntry:false});

function localVault(dir, session) {
  const folder = join(dir,'thehivecomb-vaults');
  const owner = stat(folder);
  if (!owner?.isDirectory() || owner.uid !== process.getuid() || (owner.mode & 0o777) !== 0o700 ||
      typeof session !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(session)) return;
  ensureNoSharedConnection(dir);
  const bytes = privateFile(join(folder,session+'.json'));
  const entry = JSON.parse(bytes);
  if (entry.session !== session || typeof entry.token !== 'string' || !/^[!-~]{1,4096}$/.test(entry.token)) return;
  const endpoint = new URL(entry.url);
  if (endpoint.protocol !== 'http:' || endpoint.hostname !== '127.0.0.1' || endpoint.pathname !== '/mcp' ||
      !endpoint.port || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) return;
  return {url:endpoint.href,token:entry.token,hash:createHash('sha256').update(bytes).digest('hex')};
}

export function scopedConnection(scope, api, dir = config()) {
  try {
    const current = scope();
    if (!current?.session || current.main !== String(api.conversationId)) return;
    return localVault(dir,current.session);
  } catch { return; }
}

export function binding(dir, session) {
  if (stat(join(dir,'thehivecomb-vaults'))) return localVault(dir,session);
  const grant = JSON.parse(privateFile(join(dir,'thehivecomb-preload.json')));
  if (!Array.isArray(grant.sessions) || !grant.sessions.includes(session)) return;
  const bytes = privateFile(join(dir,'thehivecomb-connection.json'));
  if (createHash('sha256').update(bytes).digest('hex') !== grant.connectionHash) return;
  const {url,token} = JSON.parse(bytes);
  return {url,token,hash:grant.connectionHash};
}

export function ensureNoSharedConnection(pi) {
  if (stat(join(pi,'thehivecomb-connection.json')) || stat(join(pi,'thehivecomb-preload.json')))
    throw Error('Existing shared Comb connection or preload grant. Remove it deliberately before using scoped vaults.');
  const path = join(pi,'mcp.json');
  if (!stat(path)) return;
  const meta = lstatSync(path);
  if (!meta.isFile() || meta.isSymbolicLink() || meta.uid !== process.getuid() || (meta.mode & 0o022) || meta.size > 1048576)
    throw Error('Untrusted MCP configuration');
  let config;
  try { config = JSON.parse(readFileSync(path,'utf8')); } catch { throw Error('Unreadable MCP configuration'); }
  const servers = config?.mcpServers;
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) throw Error('Unrecognized MCP configuration');
  for (const [name,value] of Object.entries(servers)) {
    if (/thehivecomb|theangry[-_]?skills/i.test(name) || /roam-stdio\.mjs|thehivecomb-connection\.json/i.test(JSON.stringify(value)))
      throw Error('Existing shared Comb MCP connection. Remove it deliberately before using scoped vaults.');
  }
}
