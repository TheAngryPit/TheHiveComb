import { spawn } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
const [root, beta, blood, gateway, port] = process.argv.slice(2);
if (
  readFileSync(join(root, '.fixture'), 'utf8') !== 'synthetic\n' ||
  readFileSync(join(gateway, '.comb-native-test'), 'utf8') !== 'synthetic\n'
)
  process.exit(2);
const current = realpathSync(join(root, 'current'));
if (current !== beta && current !== blood) process.exit(2);
const binary = join(current, current === beta ? 'bin/thehivecomb' : 'bin/comb-gateway');
const child = spawn(binary, ['v2', 'gateway', 'serve', '--gateway-dir', gateway, '--port', port, '--json'], {
  stdio: 'inherit',
});
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal));
child.on('error', () => process.exit(1));
child.on('exit', (code) => process.exit(code ?? 1));
