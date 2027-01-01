import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runManaged } from '../src/update-managed.js';

test('beta revision auto update selects 9.2, respects rollback hold, and rejects explicit downgrade', async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'comb-managed-revision-')));
  const originalFetch = globalThis.fetch;
  t.after(async () => { globalThis.fetch = originalFetch; await fs.rm(root, {recursive: true, force: true}); });
  await runManaged(['--recover', root], () => 0);
  async function put(name: string, version: string) {
    const parent = path.join(root, 'releases', name), app = path.join(parent, 'thehivecomb');
    await fs.mkdir(app, {recursive: true, mode: 0o700});
    await fs.writeFile(path.join(parent, 'receipt.json'), JSON.stringify({version, hash:createHash('sha256').digest('hex')}));
    return app;
  }
  const old = await put('old', '0.1.0-beta.9');
  const next = await put('next', '0.1.0-beta.9.2');
  await fs.symlink(old, path.join(root, 'current'));
  let requested = '';
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.startsWith('https://api.github.com/')) return Response.json([{tag_name:'v0.1.0-beta.9.2', draft:false, prerelease:true,
      assets:['', '.sig'].map(s => ({name:`thehivecomb-0.1.0-beta.9.2-${process.platform === 'darwin' ? 'darwin-arm64.dmg' : 'linux-x64.tar.gz'}${s}`, state:'uploaded'}))}]);
    requested = url;
    throw new Error('test_download_stopped');
  };
  const report: Array<{status:string; version?:string}> = [];
  const capture = (status:string, details:object) => { report.push({status,...details}); return 0; };
  await assert.rejects(runManaged(['--auto',root,'--channel','beta'], capture), /test_download_stopped/);
  assert.match(requested, /v0\.1\.0-beta\.9\.2\/thehivecomb-0\.1\.0-beta\.9\.2-/);
  requested = '';
  await assert.rejects(runManaged(['--apply',root,'--version','0.1.0-beta.9.2'], capture), /test_download_stopped/);
  assert.match(requested, /v0\.1\.0-beta\.9\.2\/thehivecomb-0\.1\.0-beta\.9\.2-/);
  await fs.symlink(next, path.join(root, 'previous'));
  requested = '';
  await runManaged(['--auto',root,'--channel','beta'], capture);
  assert.equal(report.at(-1)?.status,'rollback_held');
  assert.equal(requested,'');
  await fs.unlink(path.join(root,'current'));
  await fs.symlink(next,path.join(root,'current'));
  await runManaged(['--auto',root,'--channel','beta'], capture);
  assert.equal(report.at(-1)?.status,'up_to_date');
  await assert.rejects(runManaged(['--apply',root,'--version','0.1.0-beta.9']), /use_rollback_for_downgrade/);
  assert.equal(await fs.readlink(path.join(root,'current')),next);
});
