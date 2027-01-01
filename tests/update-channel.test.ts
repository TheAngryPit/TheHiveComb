import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseRelease, compareVersions } from '../src/update-channel.js';

test('automatic updates require a complete signed pair and never select a draft', () => {
  const release = (v: string) => ({
    tag_name: 'v' + v,
    draft: false,
    prerelease: v.includes('-'),
    assets: ['', '.sig'].map((s) => ({ name: 'thehivecomb-' + v + '-linux-x64.tar.gz' + s, state: 'uploaded' })),
  });
  const rows = [
    release('1.1.1-beta.10'),
    release('1.1.1-beta.9'),
    release('1.0.0'),
    { ...release('2.0.0'), draft: true },
  ];
  assert.equal(chooseRelease(rows, 'beta', 'linux', 'x64'), '1.1.1-beta.10');
  assert.equal(chooseRelease(rows, 'stable', 'linux', 'x64'), '1.0.0');
  assert.throws(
    () => chooseRelease([{ ...release('2.0.0'), assets: [] }, ...rows], 'stable', 'linux', 'x64'),
    /incomplete/,
  );
  assert.throws(() => chooseRelease([], 'stable', 'linux', 'x64'));
  assert.ok(compareVersions('1.0.0', '1.0.0-rc.987') > 0);
  assert.ok(compareVersions('1.0.0-beta.9', '1.0.0-beta.10') < 0);
});

test('the legacy macOS channel locates the signed beta.7 tar before the first DMG', () => {
  const assets = ['', '.sig'].map((ext) => ({
    name: 'thehivecomb-0.1.0-beta.7-darwin-arm64.tar.gz' + ext,
    state: 'uploaded',
  }));
  assert.equal(
    chooseRelease([{ tag_name: 'v0.1.0-beta.7', draft: false, prerelease: true, assets }], 'beta', 'darwin', 'arm64'),
    '0.1.0-beta.7',
  );
});


test('numeric beta revisions are compared and selected without downgrading or skipping signatures', () => {
  const release = (v: string, ready = true) => ({
    tag_name: 'v' + v, draft: false, prerelease: true,
    assets: ready ? ['', '.sig'].map(s => ({name: `thehivecomb-${v}-linux-x64.tar.gz${s}`, state: 'uploaded'})) : [],
  });
  assert.ok(compareVersions('0.1.0-beta.9', '0.1.0-beta.9.1') < 0);
  assert.ok(compareVersions('0.1.0-beta.9.1', '0.1.0-beta.9.2') < 0);
  assert.ok(compareVersions('0.1.0-beta.9.2', '0.1.0-beta.10') < 0);
  assert.ok(compareVersions('0.1.0-beta.9.10', '0.1.0-beta.9.2') > 0);
  assert.ok(compareVersions('0.1.0-beta.9.2', '0.1.0') < 0);
  assert.equal(chooseRelease([release('0.1.0-beta.9'), release('0.1.0-beta.9.2'), release('0.1.0-beta.9.1')], 'beta', 'linux', 'x64'), '0.1.0-beta.9.2');
  assert.throws(() => chooseRelease([release('0.1.0-beta.9'), release('0.1.0-beta.9.2', false)], 'beta', 'linux', 'x64'), /release_incomplete/);
  assert.throws(() => compareVersions('0.1.0-beta.9.02', '0.1.0-beta.9'), /invalid_release_version/);
});
