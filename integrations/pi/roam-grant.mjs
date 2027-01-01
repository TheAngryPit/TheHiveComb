import { createHash } from 'node:crypto';
import { writeFileSync, lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { privateFile } from './roam/binding.mjs';

const sessions = [...new Set(process.argv.slice(2))];
if (!sessions.length || sessions.length > 64 || sessions.some(id => !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(id)))
  throw Error('Provide one or more exact Pi Roam session IDs.');
const dir = join(homedir(),'.config','pi');
if (lstatSync(join(dir,'thehivecomb-vaults'),{throwIfNoEntry:false})) throw Error('Remove scoped vault grants before using shared mode.');
const connection = privateFile(join(dir,'thehivecomb-connection.json'));
const connectionHash = createHash('sha256').update(connection).digest('hex');
writeFileSync(join(dir,'thehivecomb-preload.json'), JSON.stringify({sessions,connectionHash}),
  {flag:'wx',mode:0o600});
console.log('Granted pre-roll to '+sessions.length+' main conversation(s).');
