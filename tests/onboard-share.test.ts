import assert from 'node:assert/strict';
import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { enrollHarness, revokeHarness } from '../src/gateway/registry.js';
import { scopeCommand } from '../src/gateway/scope-command.js';
import { guideShare, shareSnapshot } from '../src/inventory/onboard-share.js';
import { callTool, startDaemon } from './fixtures/gateway.js';

async function fixture(run: (ctx: { dir: string; first: Awaited<ReturnType<typeof enrollHarness>>; second: Awaited<ReturnType<typeof enrollHarness>>; port: number }) => Promise<void>) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'comb-onboard-share-'));
  try {
    const vault = path.join(base, 'vault');
    const dir = path.join(base, 'gateway');
    for (const name of ['alpha', 'beta', 'gamma']) {
      const folder = path.join(vault, name);
      await fs.mkdir(folder, { recursive: true });
      await fs.writeFile(path.join(folder, 'SKILL.md'), `---\nname: ${name}\ndescription: test ${name}\n---\nProcedure ${name}\n`);
    }
    const first = await enrollHarness(dir, { mode: 'owner_vault', host: 'codex', vaultRoot: vault });
    const second = await enrollHarness(dir, { mode: 'owner_vault', host: 'claude', vaultRoot: vault });
    const daemon = await startDaemon(dir);
    const exited = once(daemon.child, 'exit');
    try { await run({ dir, first, second, port: daemon.port }); }
    finally { daemon.child.kill('SIGTERM'); await exited; }
  } finally { await fs.rm(base, { recursive: true, force: true }); }
}

async function status(port: number, token: string, name: string) {
  const response = await callTool(port, token, 'load', { name });
  assert.equal(response.status, 200);
  return response.json.result.structuredContent.status;
}

function scripted(answers: string[]) {
  const messages: string[] = [];
  return {
    messages,
    ask: async (prompt: string) => {
      messages.push(prompt);
      const answer = answers.shift();
      if (answer === undefined) throw new Error('unexpected prompt');
      return answer;
    },
    print: (line: string) => messages.push(line)
  };
}

test('guided selection narrows one registration and preserves the other', async () => {
  await fixture(async ({ dir, first, second, port }) => {
    assert.equal(await status(port, first.token, 'alpha'), 'ok');
    assert.equal(await status(port, first.token, 'beta'), 'ok');
    const before = await shareSnapshot(dir, first.entry.id);
    assert.deepEqual(before.skills.map(skill => skill.folder), ['alpha', 'beta', 'gamma']);
    const ui = scripted(['1,3', first.entry.id]);
    assert.equal(await guideShare(dir, first.entry.id, ui.ask, ui.print), true);
    assert.equal(await status(port, first.token, 'alpha'), 'ok');
    assert.equal(await status(port, first.token, 'beta'), 'not_found');
    assert.equal(await status(port, first.token, 'gamma'), 'ok');
    assert.equal(await status(port, second.token, 'beta'), 'ok');
    const after = await shareSnapshot(dir, first.entry.id);
    assert.deepEqual(after.skills.map(skill => [skill.folder, skill.allowed]), [['alpha', true], ['beta', false], ['gamma', true]]);
  });
});

test('guided selection adds to an existing restricted scope and preserves prior access', async () => {
  await fixture(async ({ dir, first, port }) => {
    const set = await scopeCommand({ gatewayDir: dir, harnessId: first.entry.id, action: 'set', names: ['alpha'], categories: [], apply: true });
    assert.equal(set.status, 'ok');
    const ui = scripted(['2', first.entry.id]);
    assert.equal(await guideShare(dir, first.entry.id, ui.ask, ui.print), true);
    assert.equal(await status(port, first.token, 'alpha'), 'ok');
    assert.equal(await status(port, first.token, 'beta'), 'ok');
    assert.equal(await status(port, first.token, 'gamma'), 'not_found');
  });
});

test('cancelled and invalid selections do not change the existing scope', async () => {
  await fixture(async ({ dir, first, port }) => {
    const before = await shareSnapshot(dir, first.entry.id);
    const cancel = scripted(['1', 'cancel']);
    assert.equal(await guideShare(dir, first.entry.id, cancel.ask, cancel.print), false);
    assert.deepEqual(await shareSnapshot(dir, first.entry.id), before);
    assert.equal(await status(port, first.token, 'beta'), 'ok');
    const bad = scripted(['999']);
    await assert.rejects(guideShare(dir, first.entry.id, bad.ask, bad.print));
    assert.deepEqual(await shareSnapshot(dir, first.entry.id), before);
  });
});

test('a registration revoked during confirmation cannot be restored by the guide', async () => {
  await fixture(async ({ dir, first, second, port }) => {
    let questions = 0;
    const ask = async () => {
      questions++;
      if (questions === 1) return '1';
      assert.equal(await revokeHarness(dir, first.entry.id), true);
      return first.entry.id;
    };
    await assert.rejects(guideShare(dir, first.entry.id, ask, () => {}));
    assert.equal((await callTool(port, first.token, 'load', { name: 'alpha' })).status, 401);
    assert.equal(await status(port, second.token, 'alpha'), 'ok');
  });
});

test('a scope changed during confirmation is not overwritten by an old selection', async () => {
  await fixture(async ({ dir, first, port }) => {
    let questions = 0;
    const ask = async () => {
      questions++;
      if (questions === 1) return '1';
      const changed = await scopeCommand({ gatewayDir: dir, harnessId: first.entry.id, action: 'set', names: ['beta'], categories: [], apply: true });
      assert.equal(changed.status, 'ok');
      return first.entry.id;
    };
    await assert.rejects(guideShare(dir, first.entry.id, ask, () => {}));
    assert.equal(await status(port, first.token, 'alpha'), 'not_found');
    assert.equal(await status(port, first.token, 'beta'), 'ok');
  });
});

test('CLI filters history by registration and reported agent, without changing scope', async () => {
  const { execFileSync } = await import('node:child_process');
  const { UsageStore } = await import('../src/gateway/usage.js');
  await fixture(async ({ dir, first, second }) => {
    const store = await UsageStore.openWritable(dir);
    try {
      for (const [harness, agent] of [[first.entry.id, 'one'], [first.entry.id, 'two'], [first.entry.id, null], [second.entry.id, 'one']] as const) {
        store.record({ harness, agent, host: 'codex', folder: 'alpha', hash: 'a'.repeat(32), op: 'load' });
      }
    } finally { store.close(); }
    const raw = execFileSync(process.execPath, ['dist/src/cli.js', 'onboard', '--access', '--gateway-dir', dir,
      '--harness-id', first.entry.id, '--history-agent', 'one', '--json'], { encoding: 'utf8' });
    const report = JSON.parse(raw);
    assert.equal(report.agentAccess, 'unverified');
    assert.equal(report.historyAgent, 'one');
    assert.equal(report.skills[0].historicalLoads, 1);
    assert.equal(report.scope, 'all');
    assert.ok(!raw.includes(first.token));
  });
});

test('a host without verified agent metadata keeps registration access', async () => {
  await fixture(async ({ dir, first }) => {
    await assert.rejects(guideShare(dir, first.entry.id, async () => '1', () => {}, 'one'), /no verified agent ID/);
    assert.equal((await shareSnapshot(dir, first.entry.id)).scope, 'all');
  });
});
