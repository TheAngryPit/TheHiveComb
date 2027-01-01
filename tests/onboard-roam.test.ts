import assert from 'node:assert/strict';
import test from 'node:test';
import { roamCatalog } from '../src/inventory/onboard-roam.js';

const skill = (name: string, source: string, path: string, disableModelInvocation = false) =>
  ({ name, source, path, disableModelInvocation, description: 'private' });
const input = (skills: unknown[], user = true, project = true) =>
  ({ looked: { kind: 'found', skills, skipped: [] }, switches: { user, project } });

test('Roam applies the actual switches before choosing the first matching name', () => {
  const both = input([skill('review', 'project', '/p'), skill('review', 'user', '/u'), skill('manual', 'user', '/m', true)]);
  assert.deepEqual(roamCatalog(both).skills, [
    { name: 'review', status: 'listed' }, { name: 'review', status: 'blocked' }, { name: 'manual', status: 'manual' }
  ]);
  assert.deepEqual(roamCatalog(input(both.looked.skills, true, false)).skills, [
    { name: 'review', status: 'blocked' }, { name: 'review', status: 'listed' }, { name: 'manual', status: 'manual' }
  ]);
  assert.match(roamCatalog(both).agent, /session unverified/);
  assert.ok(!JSON.stringify(roamCatalog(both)).includes('private'));
});

test('Roam rejects denied, incomplete, malformed and ambiguous evidence', () => {
  const base = input([skill('review', 'user', '/u')]);
  assert.throws(() => roamCatalog({ looked: { kind: 'denied' }, switches: { user: true, project: true } }), /invalid_roam/);
  assert.throws(() => roamCatalog({ looked: base.looked, switches: { user: true } }), /invalid_roam/);
  assert.throws(() => roamCatalog(input([{ ...skill("review", "user", "/u"), disableModelInvocation: undefined }])), /invalid_roam/);
  assert.throws(() => roamCatalog(input([skill('x', 'unknown', '/u')])), /invalid_roam/);
  assert.throws(() => roamCatalog({ ...base, looked: { ...base.looked, skipped: [{ path: '/x' }] } }), /invalid_roam/);
  assert.throws(() => roamCatalog(input([skill('\u001b[31m', 'user', '/u')])), /invalid_roam/);
});
