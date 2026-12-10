import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startGateway } from '../src/gateway/server.js';
import { preloadBodyChars, writePreloadConfig } from '../src/gateway/preload.js';
import { cli, post, rpc } from './fixtures/gateway.js';
import { fakeSystemOne, privateKey } from './fixtures/system-one.js';

async function hintFor(skills: Array<[string, string, string]>, pick: string, message: string) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'gateway-preload-'));
  const vault = path.join(base, 'vault');
  const gatewayDir = path.join(base, 'gateway');
  for (const [name, description, body] of skills) {
    await fs.mkdir(path.join(vault, name), { recursive: true });
    await fs.writeFile(path.join(vault, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n${body}`);
  }
  const enrolled = cli(['enroll', '--gateway-dir', gatewayDir, '--mode', 'owner-vault', '--host', 'claude', '--vault-root', vault]);
  assert.equal(enrolled.exit, 0, JSON.stringify(enrolled.body));
  const model = await fakeSystemOne({ pick, p: 0.95, fits: 0.95 });
  await writePreloadConfig(gatewayDir, { keyFile: await privateKey(), baseUrl: model.url });
  const gateway = await startGateway({ gatewayDir, port: 0 });
  try {
    const reply = await post(gateway.port, rpc('theangryskills/hint', { message }), { token: enrolled.body.token });
    return { result: reply.json.result, requests: model.seen.length };
  } finally {
    await gateway.close();
    await model.close();
    await fs.rm(base, { recursive: true, force: true });
  }
}

test('a preload carries a short skill whole and one Jev call is all it costs', async () => {
  const { result, requests } = await hintFor([['alpha', 'Polish landing page typography', '# alpha\nstep one\n'], ['beta', 'Audit authentication flows', '# beta\n']], 'alpha', 'polish my landing page');
  assert.equal(result.status, 'ok');
  assert.equal(result.action, 'hint');
  assert.equal(result.skill, 'alpha');
  assert.match(result.text, /^Preloaded skill: alpha \(p_fit 0\.95, p_pick 0\.95\)\./);
  assert.ok(result.text.endsWith('# alpha\nstep one\n'));
  assert.equal(requests, 1);
});

test('a long skill is cut at the stated size and the cut is said in the text', async () => {
  const long = `# alpha\n${'x'.repeat(preloadBodyChars * 2)}\n`;
  const { result } = await hintFor([['alpha', 'Polish landing page typography', long], ['beta', 'Audit authentication flows', '# beta\n']], 'alpha', 'polish my landing page');
  assert.equal(result.status, 'ok');
  assert.match(result.text, /\[Preload cut at 8000 of \d+ characters/);
  assert.ok(result.text.length < preloadBodyChars + 600, `text is ${result.text.length} characters`);
});
