import assert from 'node:assert/strict';
import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { enrollHarness, revokeHarness } from '../src/gateway/registry.js';
import { guideShare, shareSnapshot } from '../src/inventory/onboard-share.js';
import { post, rpc, startDaemon } from './fixtures/gateway.js';

type AgentScope = { id: string; folders: string[] };
type Context = {
  dir: string;
  first: Awaited<ReturnType<typeof enrollHarness>>;
  second: Awaited<ReturnType<typeof enrollHarness>>;
  port: number;
  writeScope: (agents: AgentScope[], parent?: string[]) => Promise<void>;
};

async function fixture(run: (ctx: Context) => Promise<void>) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'comb-onboard-agent-'));
  try {
    const vault = path.join(base, 'vault');
    const dir = path.join(base, 'gateway');
    for (const [folder, name] of [['alpha', 'alpha'], ['beta', 'beta'], ['gamma', 'alias']]) {
      await fs.mkdir(path.join(vault, folder), { recursive: true });
      await fs.writeFile(path.join(vault, folder, 'SKILL.md'), `---\nname: ${name}\ndescription: test ${name}\n---\nProcedure ${name}\n`);
    }
    const first = await enrollHarness(dir, { mode: 'owner_vault', host: 'openclaw', vaultRoot: vault });
    const second = await enrollHarness(dir, { mode: 'owner_vault', host: 'openclaw', vaultRoot: vault });
    const writeScope = async (agents: AgentScope[], parent?: string[]) => {
      const folder = path.join(dir, 'scopes');
      await fs.mkdir(folder, { recursive: true, mode: 0o700 });
      await fs.writeFile(path.join(folder, `${first.entry.id}.json`), JSON.stringify({
        schema_version: 'theangryskills.harness-scope.v2', all: parent === undefined,
        folders: parent ?? [], categories: [], agents
      }), { mode: 0o600 });
    };
    const daemon = await startDaemon(dir);
    const exited = once(daemon.child, 'exit');
    try { await run({ dir, first, second, port: daemon.port, writeScope }); }
    finally { daemon.child.kill('SIGTERM'); await exited; }
  } finally { await fs.rm(base, { recursive: true, force: true }); }
}

async function load(port: number, token: string, name: string, agent?: string) {
  const params = {
    name: 'load', arguments: { name },
    ...(agent === undefined ? {} : { _meta: { 'theangryskills/view': { agent } } })
  };
  const response = await post(port, rpc('tools/call', params), { token });
  assert.equal(response.status, 200);
  return response.json.result.structuredContent.status;
}

function scripted(answers: string[]) {
  return {
    ask: async () => {
      const answer = answers.shift();
      if (answer === undefined) throw new Error('unexpected prompt');
      return answer;
    },
    print: (_line: string) => {}
  };
}

test('agent selections narrow a shared registration and deny absent and unknown agent IDs', async () => {
  await fixture(async ({ first, second, port, writeScope }) => {
    await writeScope([{ id: 'one', folders: ['alpha'] }, { id: 'two', folders: ['beta'] }]);
    assert.equal(await load(port, first.token, 'alpha', 'one'), 'ok');
    assert.equal(await load(port, first.token, 'beta', 'one'), 'not_found');
    assert.equal(await load(port, first.token, 'alpha', 'two'), 'not_found');
    assert.equal(await load(port, first.token, 'beta', 'two'), 'ok');
    assert.equal(await load(port, first.token, 'alpha', 'unknown'), 'not_found');
    assert.equal(await load(port, first.token, 'alpha'), 'not_found');
    assert.equal(await load(port, second.token, 'alpha'), 'ok');
  });
});

test('an agent selection cannot widen the parent scope or grant by the skill display name', async () => {
  await fixture(async ({ first, port, writeScope }) => {
    await writeScope([{ id: 'one', folders: ['alpha', 'beta'] }, { id: 'alias-agent', folders: ['alias'] }], ['alpha', 'gamma']);
    assert.equal(await load(port, first.token, 'alpha', 'one'), 'ok');
    assert.equal(await load(port, first.token, 'beta', 'one'), 'not_found');
    assert.equal(await load(port, first.token, 'alias', 'alias-agent'), 'not_found');
  });
});

test('an agent scope update takes effect on the next request and does not change the other agent', async () => {
  await fixture(async ({ first, port, writeScope }) => {
    await writeScope([{ id: 'one', folders: ['alpha'] }, { id: 'two', folders: ['beta'] }]);
    assert.equal(await load(port, first.token, 'alpha', 'one'), 'ok');
    await writeScope([{ id: 'one', folders: [] }, { id: 'two', folders: ['beta'] }]);
    assert.equal(await load(port, first.token, 'alpha', 'one'), 'not_found');
    assert.equal(await load(port, first.token, 'beta', 'two'), 'ok');
  });
});

test('revoking the shared registration blocks every identified agent', async () => {
  await fixture(async ({ dir, first, port, writeScope }) => {
    await writeScope([{ id: 'one', folders: ['alpha'] }, { id: 'two', folders: ['beta'] }]);
    assert.equal(await load(port, first.token, 'alpha', 'one'), 'ok');
    assert.equal(await revokeHarness(dir, first.entry.id), true);
    for (const agent of ['one', 'two']) {
      const reply = await post(port, rpc('tools/call', { name: 'load', arguments: { name: 'alpha' }, _meta: { 'theangryskills/view': { agent } } }), { token: first.token });
      assert.equal(reply.status, 401);
    }
  });
});

test('guided agent selection preserves an existing parent restriction', async () => {
  await fixture(async ({ dir, first, port }) => {
    const folder = path.join(dir, 'scopes');
    await fs.mkdir(folder, { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(folder, `${first.entry.id}.json`), JSON.stringify({
      schema_version: 'theangryskills.harness-scope.v1', folders: ['alpha'], categories: []
    }), { mode: 0o600 });
    const ui = scripted(['1', first.entry.id]);
    assert.equal(await guideShare(dir, first.entry.id, ui.ask, ui.print, 'one'), true);
    assert.equal(await load(port, first.token, 'alpha', 'one'), 'ok');
    assert.equal(await load(port, first.token, 'beta', 'one'), 'not_found');
    const snapshot = await shareSnapshot(dir, first.entry.id, 'one');
    assert.equal(snapshot.skills.find(skill => skill.folder === 'alpha')?.allowed, true);
    assert.equal(snapshot.skills.find(skill => skill.folder === 'beta')?.allowed, false);
  });
});

test('guided revocation removes one agent selection and preserves another', async () => {
  await fixture(async ({ dir, first, port, writeScope }) => {
    await writeScope([{ id: 'one', folders: ['alpha'] }, { id: 'two', folders: ['beta'] }]);
    const ui = scripted(['none', first.entry.id]);
    assert.equal(await guideShare(dir, first.entry.id, ui.ask, ui.print, 'one'), true);
    assert.equal(await load(port, first.token, 'alpha', 'one'), 'not_found');
    assert.equal(await load(port, first.token, 'beta', 'two'), 'ok');
  });
});

test('guided selection rejects a concurrent change instead of restoring revoked access', async () => {
  await fixture(async ({ dir, first, port, writeScope }) => {
    await writeScope([{ id: 'one', folders: ['alpha'] }, { id: 'two', folders: ['beta'] }]);
    let questions = 0;
    const ask = async () => {
      questions++;
      if (questions === 1) return '1,2';
      await writeScope([{ id: 'one', folders: [] }, { id: 'two', folders: ['beta'] }]);
      return first.entry.id;
    };
    await assert.rejects(guideShare(dir, first.entry.id, ask, () => {}, 'one'));
    assert.equal(await load(port, first.token, 'alpha', 'one'), 'not_found');
    assert.equal(await load(port, first.token, 'beta', 'two'), 'ok');
  });
});

test('a malformed agent scope fails closed for identified and unidentified requests', async () => {
  await fixture(async ({ dir, first, port, writeScope }) => {
    await writeScope([{ id: 'one', folders: ['alpha'] }]);
    const file = path.join(dir, 'scopes', `${first.entry.id}.json`);
    for (const invalid of [
      { schema_version: 'theangryskills.harness-scope.v2', all: true, folders: ['alpha'], categories: [], agents: [{ id: 'one', folders: ['alpha'] }] },
      { schema_version: 'theangryskills.harness-scope.v2', all: true, folders: [], categories: [], agents: [{ id: 'one', folders: ['alpha'] }, { id: 'one', folders: ['beta'] }] },
      { schema_version: 'theangryskills.harness-scope.v2', all: true, folders: [], categories: [], agents: 'one' }
    ]) {
      await fs.writeFile(file, JSON.stringify(invalid), { mode: 0o600 });
      assert.equal(await load(port, first.token, 'alpha', 'one'), 'not_found');
      assert.equal(await load(port, first.token, 'alpha'), 'not_found');
    }
  });
});

test('agent selection revoked while a request uploads is enforced before its load', async () => {
  const { default: http } = await import('node:http');
  await fixture(async ({ first, port, writeScope }) => {
    await writeScope([{ id: 'one', folders: ['alpha'] }]);
    const requestBody = JSON.stringify(rpc('tools/call', {
      name: 'load', arguments: { name: 'alpha' }, _meta: { 'theangryskills/view': { agent: 'one' } }
    }));
    let connectionReady!: () => void;
    const connected = new Promise<void>(resolve => { connectionReady = resolve; });
    const result = new Promise<{ status: number; body: { result: { structuredContent: { status: string } } } }>((resolve, reject) => {
      const request = http.request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${first.token}` } }, response => {
        let body = '';
        response.on('data', chunk => { body += chunk; });
        response.on('end', () => resolve({ status: response.statusCode!, body: JSON.parse(body) }));
      });
      request.on('error', reject);
      request.on('socket', socket => {
        socket.once('connect', () => {
          request.write(requestBody.slice(0, -1));
          connectionReady();
        });
      });
      connected.then(async () => {
        try {
          await writeScope([{ id: 'one', folders: [] }]);
          request.end(requestBody.slice(-1));
        } catch (error) { request.destroy(error instanceof Error ? error : new Error("Write failed")); }
      }, reject);
    });
    const response = await result;
    assert.equal(response.status, 200);
    assert.equal(response.body.result.structuredContent.status, 'not_found');
  });
});

test('restoring the registration keeps the original restriction and requires confirmation', async () => {
  const { restoreRegistration } = await import('../src/inventory/onboard-share.js');
  await fixture(async ({ dir, first, port, writeScope }) => {
    await writeScope([{ id: 'one', folders: [] }], ['alpha']);
    assert.equal(await restoreRegistration(dir, first.entry.id, async () => '', () => {}), false);
    assert.equal(await load(port, first.token, 'alpha', 'one'), 'not_found');
    assert.equal(await restoreRegistration(dir, first.entry.id, async () => first.entry.id, () => {}), true);
    assert.equal(await load(port, first.token, 'alpha'), 'ok');
    assert.equal(await load(port, first.token, 'beta'), 'not_found');
  });
});
