import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { existsSync, mkdirSync, writeFileSync, readFileSync, unlinkSync, renameSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync } from 'node:fs';
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fileDigest = value => createHash('sha256').update(value).digest('hex');

const [host, action, ...extra] = process.argv.slice(2);
if (!['pi','pi-roam'].includes(host) || !['preview','install','remove','upgrade','rollback-preload'].includes(action) || extra.length)
  throw Error('Usage: node connect.mjs pi|pi-roam preview|install|remove|upgrade|rollback-preload');
const home = homedir();
const folder = host === 'pi' ? join(home,'.pi','agent') : join(home,'.config','pi');
const config = join(folder,'mcp.json');
const receipt = join(folder,'thehivecomb-receipt.json');
const extension = host === 'pi' ? join(folder,'extensions','thehivecomb-preload.mjs') : null;
const bridge = host === 'pi-roam' ? join(folder,'roam-stdio.mjs') : null;
const connection = host === 'pi-roam' ? join(folder,'thehivecomb-connection.json') : null;
const gateway = resolve(process.env.COMB_GATEWAY_DIR || join(home,'.theangryskills/gateway'));
const command = process.env.COMB_BIN;
const port = Number(process.env.COMB_PORT || 4791);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid port');
const url = 'http://127.0.0.1:' + port + '/mcp';
const legacyEntry = token => ({mcpServers:{thehivecomb:{url,headers:{Authorization:'Bearer '+token},
  ...(host === 'pi' ? {exposure:'deferred'} : {})}}});
const entry = token => host === 'pi' ? legacyEntry(token) : {mcpServers:{thehivecomb:{command:process.execPath,args:[bridge]}}};
function run(op,...args) {
  if (!command || !command.startsWith('/')) throw Error('Set COMB_BIN to the absolute path of the trusted Comb CLI');
  let result;
  try { result = JSON.parse(execFileSync(command,['v2','gateway',op,'--gateway-dir',gateway,...args,'--json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']})); } catch { throw Error('Gateway operation failed: '+op); }
  if (result.status !== 'ok') throw Error('Gateway operation failed');
  return result;
}
const read = path => {
  if (!lstatSync(path).isFile()) throw Error('Expected regular file');
  try { return JSON.parse(readFileSync(path,'utf8')); } catch { throw Error('Unreadable configuration'); }
};
const write = (path,value) => writeFileSync(path,JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'});
function replaceFile(path, value) {
  const temporary = path + '.' + randomUUID();
  try { write(temporary, value); renameSync(temporary,path); }
  finally { if (existsSync(temporary)) unlinkSync(temporary); }
}
const replaceReceipt = value => replaceFile(receipt, value);
function enrolled() {
  const prior = read(receipt);
  if (prior.host !== host || prior.gateway !== gateway || prior.url !== url || typeof prior.id !== 'string' || !prior.id.startsWith(host+'-'))
    throw Error('Receipt mismatch');
  const current = read(config);
  const auth = current.mcpServers?.thehivecomb?.headers?.Authorization;
  if (digest(current) !== prior.hash || (host === 'pi' && !auth?.startsWith('Bearer ')))
    throw Error('Configuration changed. Keep it and revoke the recorded enrollment manually.');
  if (host === 'pi-roam' && prior.bridgeHash) {
    if (!lstatSync(bridge).isFile() || fileDigest(readFileSync(bridge)) !== prior.bridgeHash ||
        !lstatSync(connection).isFile() || fileDigest(readFileSync(connection)) !== prior.connectionHash ||
        (lstatSync(connection).mode & 0o077) !== 0 || (typeof current.mcpServers?.thehivecomb?.command !== 'string' || !isAbsolute(current.mcpServers.thehivecomb.command)) ||
        JSON.stringify(current.mcpServers?.thehivecomb?.args) !== JSON.stringify([bridge]))
      throw Error('Bridge or connection changed. Keep it and revoke the recorded enrollment manually.');
  } else if (host === 'pi-roam' && !auth?.startsWith('Bearer ')) {
    throw Error('Unrecognized Pi Roam enrollment.');
  }
  return prior;
}
function checkedExtension(prior) {
  if (!prior.extensionHash || !extension || !lstatSync(extension).isFile() || fileDigest(readFileSync(extension)) !== prior.extensionHash)
    throw Error('Preload extension changed. Keep it and revoke the recorded enrollment manually.');
}
if (action === 'preview') {
  console.log({host,config,url,existing:existsSync(config),receipt:existsSync(receipt),preloadExtension:extension,extensionExists:extension ? existsSync(extension) : null});
} else if (action === 'install') {
  if (bridge && lstatSync(join(folder,'thehivecomb-vaults'),{throwIfNoEntry:false})) throw Error('Scoped Pi Roam mode is active. Do not mix machine and session grants.');
  if (existsSync(config) || existsSync(receipt) || (extension && existsSync(extension)) || (bridge && (existsSync(bridge) || existsSync(connection)))) throw Error('Existing configuration, receipt or extension. Nothing changed.');
  if (!process.env.COMB_VAULT) throw Error('Choose a trusted COMB_VAULT');
  mkdirSync(folder,{recursive:true,mode:0o700});
  const result = run('enroll','--host',host,'--vault-root',resolve(process.env.COMB_VAULT));
  const id = result.harness_id;
  let saved = false, extensionSaved = false, bridgeSaved = false, connectionSaved = false;
  try {
    if (!id || !result.token) throw Error('Invalid enrollment');
    const extensionBytes = extension ? readFileSync(new URL('preload.mjs',import.meta.url)) : null;
    const bridgeBytes = bridge ? readFileSync(new URL('roam-stdio.mjs',import.meta.url)) : null;
    if (bridgeBytes) {
      writeFileSync(bridge,bridgeBytes,{mode:0o700,flag:'wx'}); bridgeSaved = true;
      write(connection,{url,token:result.token}); connectionSaved = true;
    }
    write(receipt,{host,gateway,url,id,hash:digest(entry(result.token)),...(extensionBytes ? {extensionHash:fileDigest(extensionBytes)} : {}),...(bridgeBytes ? {bridgeHash:fileDigest(bridgeBytes),connectionHash:fileDigest(readFileSync(connection))} : {})});
    saved = true;
    if (extensionBytes) {
      mkdirSync(join(folder,'extensions'),{recursive:true,mode:0o700});
      writeFileSync(extension,extensionBytes,{mode:0o600,flag:'wx'});
      extensionSaved = true;
    }
    write(config,entry(result.token));
  } catch (error) {
    run('revoke','--harness-id',id);
    if (extensionSaved) unlinkSync(extension);
    if (connectionSaved) unlinkSync(connection);
    if (bridgeSaved) unlinkSync(bridge);
    if (saved) unlinkSync(receipt);
    throw error;
  }
  console.log('Registered',host,id);
} else if (action === 'upgrade') {
  const prior = enrolled();
  if (host === 'pi-roam') {
    if (prior.bridgeHash) {
      const current = read(config);
      const bytes = readFileSync(new URL('roam-stdio.mjs',import.meta.url));
      if (fileDigest(bytes) !== prior.bridgeHash) throw Error('Bridge version changed. Preserve it until its update has a rollback.');
      const next = entry('');
      if (digest(current) !== digest(next)) {
        replaceFile(config,next);
        try { replaceReceipt({...prior,hash:digest(next)}); }
        catch (error) { replaceFile(config,current); throw error; }
        console.log('Pi Roam Node path updated');
      } else console.log('Pi Roam connection already current');
    } else {
      if (existsSync(bridge) || existsSync(connection)) throw Error('Existing bridge or connection. Nothing changed.');
      const current = read(config);
      const auth = current.mcpServers.thehivecomb.headers.Authorization;
      const token = auth.slice('Bearer '.length);
      if (!token || digest(current) !== digest(legacyEntry(token))) throw Error('Unrecognized Pi Roam configuration.');
      const bytes = readFileSync(new URL('roam-stdio.mjs',import.meta.url));
      let bridgeSaved = false, connectionSaved = false, configSaved = false;
      try {
        writeFileSync(bridge,bytes,{mode:0o700,flag:'wx'}); bridgeSaved = true;
        write(connection,{url,token}); connectionSaved = true;
        replaceFile(config,entry(token)); configSaved = true;
        replaceReceipt({...prior,hash:digest(entry(token)),bridgeHash:fileDigest(bytes),connectionHash:fileDigest(readFileSync(connection))});
      } catch (error) {
        if (configSaved) replaceFile(config,current);
        if (connectionSaved) unlinkSync(connection);
        if (bridgeSaved) unlinkSync(bridge);
        throw error;
      }
      console.log('Pi Roam connection upgraded with existing enrollment');
    }
  } else {
    const bytes = readFileSync(new URL('preload.mjs',import.meta.url));
    const hash = fileDigest(bytes);
    if (prior.extensionHash) {
      checkedExtension(prior);
      if (prior.extensionHash !== hash) throw Error('Another recorded extension version is installed. Preserve it until its update has a rollback.');
      console.log('Pi preload already current');
    } else {
      mkdirSync(join(folder,'extensions'),{recursive:true,mode:0o700});
      let created = false;
      try {
        if (existsSync(extension)) {
          if (!lstatSync(extension).isFile() || fileDigest(readFileSync(extension)) !== hash)
            throw Error('Existing preload extension differs. Nothing changed.');
        } else {
          writeFileSync(extension,bytes,{mode:0o600,flag:'wx'});
          created = true;
        }
        replaceReceipt({...prior,extensionHash:hash});
      } catch (error) {
        if (created) unlinkSync(extension);
        throw error;
      }
      console.log('Pi preload added to existing enrollment');
    }
  }
} else if (action === 'rollback-preload') {
  if (!extension) throw Error('Preload rollback is available for Pi CLI only');
  const prior = enrolled();
  if (!prior.extensionHash) throw Error('No recorded preload to roll back');
  checkedExtension(prior);
  const oldBytes=readFileSync(extension);
  unlinkSync(extension);
  try {
    const {extensionHash: ignored, ...previous} = prior;
    replaceReceipt(previous);
  } catch (error) {
    writeFileSync(extension,oldBytes,{mode:0o600,flag:'wx'});
    throw error;
  }
  console.log('Pi preload removed, enrollment kept');
} else {
  const prior = enrolled();
  if (prior.extensionHash) checkedExtension(prior);
  run('revoke','--harness-id',prior.id);
  if (prior.extensionHash) unlinkSync(extension);
  if (prior.bridgeHash) { unlinkSync(bridge); unlinkSync(connection); }
  unlinkSync(config);
  unlinkSync(receipt);
  console.log('Removed',host);
}
