import { ensureNoSharedConnection } from './roam/binding.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

const [action, session, ...extra] = process.argv.slice(2);
if (!['grant','revoke'].includes(action) || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(session || '') || extra.length)
  throw Error('Usage: node roam-vault.mjs grant|revoke SESSION_ID');
const home = homedir(), config = join(home,'.config'), pi = join(config,'pi'), folder = join(pi,'thehivecomb-vaults');
const target = join(folder,session+'.json');
const gateway = resolve(process.env.COMB_GATEWAY_DIR || join(home,'.theangryskills','gateway'));
const command = process.env.COMB_BIN;
const port = Number(process.env.COMB_PORT || 4791);
if (!command || !isAbsolute(command)) throw Error('Set COMB_BIN to the absolute path of the trusted Comb CLI');
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid port');
const url = 'http://127.0.0.1:'+port+'/mcp';
function checkedDirectory(path, create = false, privateMode = false) {
  if (create) try { mkdirSync(path,{mode:0o700}); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid() || (stat.mode & (privateMode ? 0o077 : 0o022)))
    throw Error('Untrusted configuration directory');
}
function privateFile(path) {
  const fd = openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o600 || stat.nlink !== 1 || stat.size > 16384)
      throw Error('Untrusted private file');
    return JSON.parse(readFileSync(fd,'utf8'));
  } finally { closeSync(fd); }
}
function run(op,...args) {
  let result;
  try { result = JSON.parse(execFileSync(command,['v2','gateway',op,'--gateway-dir',gateway,...args,'--json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']})); }
  catch { throw Error('Gateway operation failed: '+op); }
  if (result.status !== 'ok') throw Error('Gateway operation failed: '+op);
  return result;
}
function registryMatches(binding) {
  const hash = createHash('sha256').update(binding.token).digest('hex');
  const row = privateFile(join(gateway,'harnesses',hash+'.json'));
  return row.id === binding.id && row.host === 'pi-roam' && row.token_sha256 === hash && row.mode === 'owner_vault';
}
checkedDirectory(config,action === 'grant');
checkedDirectory(pi,action === 'grant');
if (action === 'grant') ensureNoSharedConnection(pi);
checkedDirectory(folder,action === 'grant',true);
if (action === 'grant') {
  if (!process.env.COMB_VAULT) throw Error('Choose a trusted COMB_VAULT');
  const fd = openSync(target,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
  let id, saved = false;
  try {
    const result = run('enroll','--host','pi-roam','--vault-root',resolve(process.env.COMB_VAULT));
    id = result.harness_id;
    if (typeof id !== 'string' || !/^pi-roam-[a-f0-9]{16}$/.test(id) || typeof result.token !== 'string' || !/^[a-f0-9]{64}$/.test(result.token))
      throw Error('Invalid gateway enrollment');
    writeFileSync(fd,JSON.stringify({session,url,token:result.token,id,gateway})+'\n');
    fsyncSync(fd);
    saved = true;
  } catch (error) {
    if (id) {
      try { run('revoke','--harness-id',id); }
      catch { throw Error('Could not revoke incomplete registration '+id+'. Preserve the grant file and inspect the gateway.'); }
    }
    unlinkSync(target);
    throw error;
  } finally { closeSync(fd); }
  if (saved) console.log('Registered Pi Roam session');
} else {
  const binding = privateFile(target);
  if (binding.session !== session || binding.gateway !== gateway || binding.url !== url ||
      typeof binding.token !== 'string' || !/^[a-f0-9]{64}$/.test(binding.token) ||
      typeof binding.id !== 'string' || !/^pi-roam-[a-f0-9]{16}$/.test(binding.id) || !registryMatches(binding))
    throw Error('Registration mismatch. Preserve the file and inspect the gateway.');
  run('revoke','--harness-id',binding.id);
  unlinkSync(target);
  console.log('Revoked Pi Roam session');
}
