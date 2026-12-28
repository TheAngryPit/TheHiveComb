import { spawn } from 'node:child_process';
import { createReadStream, promises as fs } from 'node:fs';
import { constants } from 'node:fs';
import path from 'node:path';
import { createGunzip } from 'node:zlib';

const limitBytes = 512 * 1024 * 1024;
const limitFile = 256 * 1024 * 1024;
const limitEntries = 20_000;
const block = 512;

function command(file: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 60_000,
      env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
    });
    let output = '';
    child.stdout.on('data', (value: Buffer) => {
      if (output.length < 8192) output += value.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(output) : reject(new Error('stage_command_failed'))));
  });
}

function field(header: Buffer, offset: number, length: number): string {
  return header
    .subarray(offset, offset + length)
    .toString('utf8')
    .replace(/\0.*$/s, '');
}

function octal(text: string): number {
  const value = text.replace(/\0.*$/s, '').trim();
  if (!/^[0-7]+$/.test(value)) throw new Error('archive_invalid_number');
  const parsed = Number.parseInt(value, 8);
  if (!Number.isSafeInteger(parsed)) throw new Error('archive_invalid_number');
  return parsed;
}

function entryName(value: string): string {
  const name = value.replace(/\/$/, '');
  if (
    !name ||
    name.length > 1024 ||
    /[\x00-\x1f\x7f\\]/.test(name) ||
    path.posix.isAbsolute(name) ||
    name.split('/').some((part) => !part || part === '.' || part === '..') ||
    (name !== 'thehivecomb' && !name.startsWith('thehivecomb/'))
  )
    throw new Error('archive_invalid_path');
  return name;
}

async function privateDirectory(dir: string): Promise<void> {
  const info = await fs.lstat(dir);
  if (
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    (typeof process.getuid === 'function' && info.uid !== process.getuid()) ||
    (info.mode & 0o077) !== 0 ||
    (await fs.realpath(dir)) !== path.resolve(dir) ||
    (await fs.readdir(dir)).length
  )
    throw new Error('stage_directory_must_be_empty_private_and_owned');
}

async function extractTar(archive: string, destination: string): Promise<void> {
  const seen = new Set<string>();
  let pending = Buffer.alloc(0),
    remaining = 0,
    padding = 0,
    total = 0,
    finished = false,
    zeroBlocks = 0;
  let output: fs.FileHandle | undefined;
  const input = createReadStream(archive);
  const stream = input.pipe(createGunzip());
  input.on('error', (error) => stream.destroy(error));
  try {
    for await (const data of stream) {
      total += data.length;
      if (total > limitBytes) throw new Error('archive_too_large');
      pending = Buffer.concat([pending, data]);
      while (pending.length) {
        if (remaining) {
          const count = Math.min(remaining, pending.length);
          await output!.writeFile(pending.subarray(0, count));
          pending = pending.subarray(count);
          remaining -= count;
          if (!remaining) {
            await output!.close();
            output = undefined;
          }
        } else if (padding) {
          const count = Math.min(padding, pending.length);
          if (pending.subarray(0, count).some((x) => x !== 0)) throw new Error('archive_invalid_padding');
          pending = pending.subarray(count);
          padding -= count;
        } else {
          if (pending.length < block) break;
          const header = pending.subarray(0, block);
          pending = pending.subarray(block);
          if (header.every((x) => x === 0)) {
            if (++zeroBlocks >= 2) finished = true;
            continue;
          }
          if (zeroBlocks || finished) throw new Error('archive_invalid_end');
          const checksum = octal(field(header, 148, 8));
          let sum = 0;
          for (let i = 0; i < block; i++) sum += i >= 148 && i < 156 ? 32 : header[i]!;
          if (sum !== checksum) throw new Error('archive_invalid_checksum');
          const type = header[156];
          if (type !== 0 && type !== 48 && type !== 53) throw new Error('archive_unsupported_entry');
          const prefix = field(header, 345, 155),
            name = entryName((prefix ? prefix + '/' : '') + field(header, 0, 100));
          if (seen.has(name) || seen.size >= limitEntries) throw new Error('archive_duplicate_or_too_many_entries');
          seen.add(name);
          const size = octal(field(header, 124, 12));
          if (size > limitFile || (type === 53 && size !== 0)) throw new Error('archive_invalid_size');
          const target = path.join(destination, ...name.split('/'));
          if (type === 53) await fs.mkdir(target, { recursive: true, mode: 0o700 });
          else {
            await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
            output = await fs.open(target, 'wx', octal(field(header, 100, 8)) & 0o111 ? 0o700 : 0o600);
            remaining = size;
            padding = (block - (size % block)) % block;
            if (!remaining) {
              await output.close();
              output = undefined;
            }
          }
        }
      }
    }
    if (!finished || pending.some((x) => x !== 0) || remaining || padding || output)
      throw new Error('archive_truncated');
  } finally {
    await output?.close();
    stream.destroy();
    input.destroy();
  }
}

async function copyTree(source: string, target: string, state = { count: 0, bytes: 0 }): Promise<void> {
  const info = await fs.lstat(source);
  if (++state.count > limitEntries || info.isSymbolicLink()) throw new Error('image_unsupported_entry');
  if (info.isDirectory()) {
    await fs.mkdir(target, { mode: 0o700 });
    for (const child of await fs.readdir(source)) {
      if (child.length > 255 || /[\x00-\x1f\x7f\\]/.test(child)) throw new Error('image_invalid_path');
      await copyTree(path.join(source, child), path.join(target, child), state);
    }
  } else if (info.isFile()) {
    state.bytes += info.size;
    if (info.size > limitFile || state.bytes > limitBytes) throw new Error('image_too_large');
    await fs.copyFile(source, target, constants.COPYFILE_EXCL);
    await fs.chmod(target, info.mode & 0o111 ? 0o700 : 0o600);
  } else throw new Error('image_unsupported_entry');
}

export async function validateRelease(root: string, version: string): Promise<void> {
  const base = await fs.lstat(root);
  if (!base.isDirectory() || base.isSymbolicLink()) throw new Error('invalid_release_root');
  for (const relative of ['package.json', 'bin/thehivecomb', 'dist/src/cli.js']) {
    let item = root;
    for (const part of relative.split('/')) {
      item = path.join(item, part);
      if ((await fs.lstat(item)).isSymbolicLink()) throw new Error('invalid_release_structure');
    }
    if (!(await fs.stat(item)).isFile()) throw new Error('invalid_release_structure');
  }
  const packageFile = await fs.stat(path.join(root, 'package.json'));
  if (!((await fs.stat(path.join(root, 'bin/thehivecomb'))).mode & 0o100)) throw new Error('invalid_release_structure');
  if (packageFile.size > 1024 * 1024) throw new Error('invalid_release_structure');
  const metadata = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  if (metadata.name !== 'thehivecomb' || metadata.version !== version) throw new Error('release_version_mismatch');
  const cli = path.join(root, 'dist/src/cli.js');
  if ((await command(process.execPath, [cli, '--version'])).trim() !== version)
    throw new Error('release_cli_version_mismatch');
}

export async function stageRelease(archive: string, version: string, emptyPrivateDir: string): Promise<string> {
  await privateDirectory(emptyPrivateDir);
  const root = path.join(emptyPrivateDir, 'thehivecomb');
  try {
    if (archive.endsWith('.tar.gz')) await extractTar(archive, emptyPrivateDir);
    else if (archive.endsWith('.dmg') && process.platform === 'darwin') {
      const mount = path.join(emptyPrivateDir, '.mount');
      await fs.mkdir(mount, { mode: 0o700 });
      let attached = false;
      try {
        await command('/usr/bin/hdiutil', [
          'attach',
          '-readonly',
          '-nobrowse',
          '-noautoopen',
          '-quiet',
          '-mountpoint',
          mount,
          archive,
        ]);
        attached = true;
        await copyTree(path.join(mount, 'thehivecomb'), root);
      } finally {
        if (attached) await command('/usr/bin/hdiutil', ['detach', '-quiet', mount]);
        await fs.rmdir(mount);
      }
    } else throw new Error('unsupported_archive_format');
    await validateRelease(root, version);
    return root;
  } catch (error) {
    await fs.rm(root, { recursive: true, force: true });
    throw error;
  }
}
