import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const anchors = JSON.parse(readFileSync(join(root, 'bench/evolution/anchors.json'), 'utf8'));
const hash = text => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
function files(path) {
  return readdirSync(join(root, path), {withFileTypes:true}).flatMap(entry => {
    const name = `${path}/${entry.name}`;
    if (entry.isDirectory()) return files(name);
    if (!entry.isFile()) throw new Error(`unexpected non-file: ${name}`);
    return [name];
  });
}
function snapshot() {
  const paths = [...anchors.files, ...anchors.directories.flatMap(files)].sort();
  return Object.fromEntries(paths.map(path => [path, hash(readFileSync(join(root, path), 'utf8'))]));
}

test('historical tasks, skills, Codex panel and OpenClaw aggregate remain frozen', () => {
  assert.deepEqual(snapshot(), anchors.sha256);
});

test('checksum comparison detects content and filename mutations while normalizing CRLF', () => {
  const original = {'skills/a/SKILL.md': hash('first\nsecond\n')};
  assert.deepEqual(original, {'skills/a/SKILL.md': hash('first\r\nsecond\r\n')});
  assert.notDeepEqual(original, {'skills/a/SKILL.md': hash('changed\nsecond\n')});
  assert.notDeepEqual(original, {'skills/b/SKILL.md': hash('first\nsecond\n')});
  const actual = snapshot();
  const path = anchors.files[0];
  assert.notDeepEqual({...actual, [path]: hash(readFileSync(join(root, path), 'utf8') + 'mutation')}, anchors.sha256);
  const renamed = {...actual, [`${path}.renamed`]: actual[path]};
  delete renamed[path];
  assert.notDeepEqual(renamed, anchors.sha256);
});

test('formal benchmark checker passes as a child process', () => {
  const checker = join(root, '.agents/skills/formal-verification-benchmark/check.mjs');
  const result = spawnSync(process.execPath, [checker], {cwd:root, encoding:'utf8'});
  assert.equal(result.status, 0, `formal checker failed: ${result.error ?? ''}\n${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /PASS \d+ generated and gate cases/);
});
