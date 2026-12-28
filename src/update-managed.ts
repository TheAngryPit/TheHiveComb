import { createHash } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { download, releaseKey, updatePlan, verifySignature } from './update.js';
import { compareVersions, latestRelease } from './update-channel.js';
import { stageRelease } from './update-stage.js';
import { recoverSwitch, switchRelease, pointer, discardUnused } from './update-switch.js';
import { probeRelease } from './update-probe.js';

async function privateRoot(dir: string) {
  const root = await fs.realpath(dir);
  const info = await fs.lstat(dir);
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0)
    throw new Error('managed_directory_must_be_private_and_owned');
  const marker = path.join(root, '.thehivecomb-managed');
  if (!(await fs.readdir(root)).length) await fs.writeFile(marker, '1\n', { flag: 'wx', mode: 0o600 });
  if (!(await fs.lstat(marker)).isFile() || (await fs.readFile(marker, 'utf8')) !== '1\n')
    throw new Error('not_a_managed_installation');
  await fs.mkdir(path.join(root, 'releases'), { mode: 0o700, recursive: true });
  await recoverSwitch(root);
  return root;
}

async function treeDigest(dir: string) {
  const hash = createHash('sha256');
  async function walk(location: string) {
    for (const name of (await fs.readdir(location)).sort()) {
      const file = path.join(location, name);
      const stat = await fs.lstat(file);
      hash.update(JSON.stringify([path.relative(dir, file), stat.mode, stat.isFile() ? stat.size : null]));
      if (stat.isDirectory()) await walk(file);
      else if (stat.isFile()) for await (const chunk of createReadStream(file)) hash.update(chunk);
      else throw new Error('unexpected_release_entry');
    }
  }
  await walk(dir);
  return hash.digest('hex');
}

async function receipt(dir: string, verify = false): Promise<string> {
  const file = path.join(path.dirname(dir), 'receipt.json');
  if (!(await fs.lstat(file)).isFile()) throw new Error('invalid_release_receipt');
  const { version, hash } = JSON.parse(await fs.readFile(file, 'utf8'));
  if (typeof version !== 'string' || typeof hash !== 'string') throw new Error('invalid_release_receipt');
  updatePlan(version);
  if (verify && hash !== (await treeDigest(dir))) throw new Error('release_changed');
  return version;
}

async function checkedCopy(from: string, to: string, limit: number) {
  const stat = await fs.lstat(from);
  if (!stat.isFile() || !stat.size || stat.size > limit) throw new Error('invalid_update_file');
  await fs.copyFile(from, to);
}

async function stage(root: string, version: string, archive?: string) {
  const plan = updatePlan(version, process.platform, process.arch, archive?.endsWith('.tar.gz') ? 'tar.gz' : undefined);
  const scratch = await fs.mkdtemp(path.join(root, '.download-'));
  try {
    const file = path.join(scratch, plan.asset);
    const signer = path.join(scratch, 'signer');
    await fs.writeFile(signer, 'thehivecomb ' + releaseKey + '\n', { mode: 0o600, flag: 'wx' });
    if (archive) {
      if (path.basename(archive) !== plan.asset) throw new Error('unexpected_asset_name');
      await checkedCopy(archive + '.sig', file + '.sig', 65536);
      await checkedCopy(archive, file, 512 * 1024 * 1024);
    } else {
      await download(plan.url + '.sig', file + '.sig', 65536);
      await download(plan.url, file, 512 * 1024 * 1024);
    }
    await verifySignature(file, file + '.sig', signer);
    const dir = await fs.mkdtemp(path.join(root, 'releases', 'r-'));
    try {
      const release = await stageRelease(file, version, dir);
      await probeRelease(release, version);
      await fs.writeFile(path.join(dir, 'receipt.json'), JSON.stringify({ version, hash: await treeDigest(release) }), {
        mode: 0o600,
        flag: 'wx',
      });
      return release;
    } catch (e) {
      if (!(await fs.readdir(dir)).includes('.mount')) await fs.rm(dir, { recursive: true, force: true });
      throw e;
    }
  } finally {
    await fs.rm(scratch, { recursive: true, force: true });
  }
}

function output(status: string, details: object) {
  process.stdout.write(JSON.stringify({ status, ...details, running_service_changed: false }) + '\n');
  return 0;
}

export async function runManaged(args: string[], report = output): Promise<number> {
  const options = {
    apply: { type: 'string' },
    auto: { type: 'string' },
    rollback: { type: 'string' },
    recover: { type: 'string' },
    archive: { type: 'string' },
    version: { type: 'string' },
    channel: { type: 'string' },
  } as const;
  const { values: v, tokens } = parseArgs({ args, options, tokens: true });
  const dir = v.apply || v.auto || v.rollback || v.recover;
  if (
    !dir ||
    tokens.length !== Object.keys(v).length ||
    [v.apply, v.auto, v.rollback, v.recover].filter((x) => x !== undefined).length !== 1 ||
    (v.apply !== undefined) !== (v.version !== undefined) ||
    (v.auto !== undefined) !== (v.channel !== undefined) ||
    (v.auto && !['stable', 'beta'].includes(v.channel ?? '')) ||
    (v.archive !== undefined && (!v.apply || !v.archive))
  )
    throw new Error('invalid_managed_update_arguments');
  if (v.version !== undefined) updatePlan(v.version);
  const root = await privateRoot(dir);
  const active = await pointer(root, 'current');
  if (v.recover) return report('recovered', { current: active });
  const probe = async (release: string) => probeRelease(release, await receipt(release, true));
  if (v.rollback) {
    const previous = await pointer(root, 'previous');
    if (!previous) throw new Error('switch_no_previous');
    await probe(previous);
    return report('rolled_back', await switchRelease(root, 'rollback', probe, active));
  }
  const version = v.version ?? (await latestRelease(v.channel!));
  if (active) {
    const current = await receipt(active, true);
    if (version === current) {
      return report('up_to_date', { version });
    }
    if (compareVersions(version, current) < 0) {
      if (v.auto) return report('already_newer', { version: current });
      throw new Error('use_rollback_for_downgrade');
    }
    const previous = await pointer(root, 'previous');
    if (v.auto && previous && compareVersions(version, await receipt(previous)) <= 0)
      return report('rollback_held', { version: current });
  }
  const target = await stage(root, version, v.archive);
  try {
    if (active) await receipt(active, true);
    const state = await switchRelease(
      root,
      target,
      async (release) => {
        await probe(release);
        if (active) await receipt(active, true);
      },
      active,
    );
    return report('activated', { ...state, version });
  } catch (error) {
    try {
      await discardUnused(root, target, (dir) => receipt(dir, true));
    } catch {
      process.stderr.write('Unconfirmed release retained for inspection.\n');
    }
    throw error;
  }
}

export async function startManaged(args: string[]) {
  const [directory, channel, gateway, port] = args;
  if (
    args.length !== 4 ||
    !directory ||
    !['stable', 'beta'].includes(channel) ||
    !path.isAbsolute(gateway) ||
    !/^\d{1,5}$/.test(port) ||
    Number(port) > 65535 ||
    !process.execve
  ) {
    throw new Error('usage: --start <managed-dir> beta|stable <absolute-gateway-dir> <port>');
  }
  const root = await privateRoot(directory);
  const registry = await fs.realpath(gateway);
  if (registry === root || registry.startsWith(root + path.sep) || root.startsWith(registry + path.sep))
    throw new Error('separate_gateway_directory_required');
  if (!(await pointer(root, 'current'))) throw new Error('install_a_first_release_before_start');
  try {
    await runManaged(['--auto', root, '--channel', channel], () => 0);
  } catch (e) {
    process.stderr.write(
      'Update unavailable, checking installed version. ' + (e instanceof Error ? e.message : 'update_failed') + '\n',
    );
  }
  await recoverSwitch(root);
  const current = await pointer(root, 'current');
  if (!current) throw new Error('missing_active_release');
  await receipt(current, true);
  process.execve(
    process.execPath,
    [
      process.execPath,
      path.join(current, 'dist/src/cli.js'),
      'v2',
      'gateway',
      'serve',
      '--gateway-dir',
      registry,
      '--port',
      port,
      '--json',
    ],
    process.env,
  );
}
