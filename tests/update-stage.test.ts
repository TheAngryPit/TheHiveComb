import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { stageRelease } from '../src/update-stage.js';

type Entry = { name: string; content?: string; type?: string };

function tar(entries: Entry[]): Buffer {
  const parts: Buffer[] = [];
  for (const { name, content = '', type = '0' } of entries) {
    const header = Buffer.alloc(512),
      body = Buffer.from(content);
    const write = (value: string, start: number, length: number) => header.write(value, start, length, 'ascii');
    const octal = (value: number, length: number) => value.toString(8).padStart(length - 1, '0') + '\0';
    write(name, 0, 100);
    write(octal(0o755, 8), 100, 8);
    write(octal(0, 8), 108, 8);
    write(octal(0, 8), 116, 8);
    write(octal(body.length, 12), 124, 12);
    write(octal(0, 12), 136, 12);
    header.fill(32, 148, 156);
    write(type, 156, 1);
    write('ustar\0', 257, 6);
    write('00', 263, 2);
    write(
      octal(
        header.reduce((sum, n) => sum + n, 0),
        8,
      ),
      148,
      8,
    );
    parts.push(header, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  return gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)]));
}

const valid: Entry[] = [
  { name: 'thehivecomb/', type: '5' },
  { name: 'thehivecomb/package.json', content: '{"name":"thehivecomb","version":"0.1.0-beta.8","type":"module"}' },
  { name: 'thehivecomb/bin/thehivecomb', content: '#!/bin/sh\nexit 0\n' },
  { name: 'thehivecomb/dist/src/cli.js', content: 'console.log("0.1.0-beta.8")\n' },
];

async function fixture(run: (base: string, destination: string) => Promise<void>): Promise<void> {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'comb-stage-test-')));
  const destination = path.join(base, 'stage');
  await fs.mkdir(destination, { mode: 0o700 });
  try {
    await run(base, destination);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
}

test('a complete signed-package layout stages without changing its source', async () =>
  fixture(async (base, destination) => {
    const archive = path.join(base, 'release.tar.gz'),
      data = tar(valid);
    await fs.writeFile(archive, data);
    const result = await stageRelease(archive, '0.1.0-beta.8', destination);
    assert.equal(result, path.join(destination, 'thehivecomb'));
    assert.deepEqual(await fs.readFile(archive), data);
    assert.equal(JSON.parse(await fs.readFile(path.join(result, 'package.json'), 'utf8')).version, '0.1.0-beta.8');
  }));

test('unsafe paths, links, duplicate entries and version mismatches leave no staged release', async () => {
  for (const entries of [
    [...valid, { name: '../outside', content: 'oops' }],
    [...valid, { name: 'thehivecomb/../../outside', content: 'oops' }],
    [...valid, { name: '/thehivecomb/outside', content: 'oops' }],
    [...valid, { name: 'thehivecomb/link', type: '2' }],
    [...valid, { name: 'thehivecomb/package.json', content: 'replacement' }],
  ])
    await fixture(async (base, destination) => {
      const archive = path.join(base, 'release.tar.gz');
      await fs.writeFile(archive, tar(entries));
      await assert.rejects(stageRelease(archive, '0.1.0-beta.8', destination));
      assert.deepEqual(await fs.readdir(destination), []);
      await assert.rejects(fs.access(path.join(base, 'outside')));
    });
  await fixture(async (base, destination) => {
    const archive = path.join(base, 'release.tar.gz');
    await fs.writeFile(archive, tar(valid));
    await assert.rejects(stageRelease(archive, '0.1.0-beta.7', destination), /release_version_mismatch/);
    assert.deepEqual(await fs.readdir(destination), []);
  });
});

test('refuses a non-private or non-empty destination', async () =>
  fixture(async (base, destination) => {
    const archive = path.join(base, 'release.tar.gz');
    await fs.writeFile(archive, tar(valid));
    await fs.chmod(destination, 0o755);
    await assert.rejects(stageRelease(archive, '0.1.0-beta.8', destination), /stage_directory/);
    await fs.chmod(destination, 0o700);
    await fs.writeFile(path.join(destination, 'keep'), 'data');
    await assert.rejects(stageRelease(archive, '0.1.0-beta.8', destination), /stage_directory/);
    assert.equal(await fs.readFile(path.join(destination, 'keep'), 'utf8'), 'data');
  }));

test('corrupt or truncated archives and a wrong CLI version fail without leaving a release', async () => {
  const wrongCli = valid.map((entry) =>
    entry.name.endsWith('cli.js') ? { ...entry, content: 'console.log("0.1.0-beta.7")' } : entry,
  );
  for (const data of [Buffer.from('bad gzip'), tar(valid).subarray(0, 30), tar(wrongCli)])
    await fixture(async (base, destination) => {
      const archive = path.join(base, 'release.tar.gz');
      await fs.writeFile(archive, data);
      await assert.rejects(stageRelease(archive, '0.1.0-beta.8', destination));
      assert.deepEqual(await fs.readdir(destination), []);
    });
  await fixture(async (base, destination) => {
    await assert.rejects(stageRelease(path.join(base, 'missing.tar.gz'), '0.1.0-beta.8', destination));
    assert.deepEqual(await fs.readdir(destination), []);
  });
});
