import assert from 'node:assert/strict';
import test from 'node:test';
import { hostCatalog } from '../src/inventory/onboard-hosts.js';

const pi = JSON.stringify({ type: 'response', command: 'get_commands', success: true, data: { commands: [
  { name: 'skill:review', source: 'skill' }, { name: 'not-a-skill', source: 'extension' },
  { name: 'skill:review', source: 'skill' }, { name: 'summary', source: 'prompt' }
] } });
const hermes = JSON.stringify({ success: true, skills: [{ name: 'review', description: 'private' }, { name: 'a/review' }], count: 2, categories: [] });

{
  const host = 'pi';
  test(`${host} imports only skills in native RPC get_commands`, async () => {
    const result = await hostCatalog(host, pi);
    await assert.rejects(hostCatalog('pi-roam', pi), /invalid_roam/);
    assert.match(result.agent, /session unverified/);
    assert.deepEqual(result.skills, [{ name: 'review', status: 'listed' }, { name: 'review', status: 'listed' }]);
  });
}

test('Hermes imports names only from its skills_list JSON', async () => {
  const result = await hostCatalog('hermes', hermes);
  assert.deepEqual(result.skills, [{ name: 'review', status: 'listed' }, { name: 'a/review', status: 'listed' }]);
  assert.ok(!JSON.stringify(result).includes('private'));
});

test('missing, unsuccessful, malformed and unsupported evidence are not treated as empty catalogs', async () => {
  await assert.rejects(hostCatalog('pi'), /evidence_required/);
  await assert.rejects(hostCatalog('claude', pi), /invalid_claude/);
  await assert.rejects(hostCatalog('pi', '{'), /invalid_json/);
  await assert.rejects(hostCatalog('pi', JSON.stringify({ success: false })), /unsuccessful/);
  await assert.rejects(hostCatalog('pi', JSON.stringify({ type: 'response', command: 'get_commands', success: true, data: { commands: [{ name: 'skill:', source: 'skill' }] } })), /invalid_pi_skill/);
  await assert.rejects(hostCatalog('hermes', JSON.stringify({ success: true, skills: [], count: 1 })), /invalid_hermes/);
  await assert.rejects(hostCatalog('hermes', 'x'.repeat(2 * 1024 * 1024 + 1)), /too_large/);
});

test('Claude commands exclude builtins and never establish permission', async () => {
  const commands = [{ name: 'compact', builtin: true }, { name: 'review', source: 'project' }];
  const raw = JSON.stringify({ type: 'control_response', response: { subtype: 'success', response: { commands } } });
  const result = await hostCatalog('claude', raw);
  assert.deepEqual(result.skills, [{ name: 'review', status: 'listed' }]);
});
