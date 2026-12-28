import { promises as fs } from 'node:fs';
import path from 'node:path';

type SwitchJournal = { format: 1; from: string | null; to: string; previous: string | null };
type Link = { value: string; ino: number; dev: number } | null;

function hasCode(error: unknown, expected: string): boolean {
  return error instanceof Error && 'code' in error && error.code === expected;
}

async function missing<T>(action: () => Promise<T>): Promise<T | null> {
  try {
    return await action();
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return null;
    throw error;
  }
}

function assertOwner(stat: { uid: number; mode: number }, privateDir = false) {
  if (
    (typeof process.getuid === 'function' && stat.uid !== process.getuid()) ||
    (privateDir && (stat.mode & 0o077) !== 0)
  )
    throw new Error('switch_directory_not_private');
}

async function validateRoot(root: string): Promise<void> {
  if (!path.isAbsolute(root) || path.normalize(root) !== root || (await fs.realpath(root)) !== root)
    throw new Error('switch_invalid_root');
  const stat = await fs.lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('switch_invalid_root');
  assertOwner(stat, true);
  const releases = await fs.lstat(path.join(root, 'releases'));
  if (!releases.isDirectory() || releases.isSymbolicLink()) throw new Error('switch_invalid_releases');
  assertOwner(releases, true);
}

async function validateTarget(root: string, target: string): Promise<void> {
  const pieces = path.relative(path.join(root, 'releases'), target).split(path.sep);
  if (
    !path.isAbsolute(target) ||
    path.normalize(target) !== target ||
    pieces.length !== 2 ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(pieces[0]!) ||
    pieces[1] !== 'thehivecomb'
  )
    throw new Error('switch_invalid_target');
  for (const component of [path.join(root, 'releases', pieces[0]!), target]) {
    const stat = await fs.lstat(component);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('switch_invalid_target');
    assertOwner(stat);
  }
  if ((await fs.realpath(target)) !== target) throw new Error('switch_invalid_target');
}

async function link(root: string, name: string): Promise<Link> {
  const file = path.join(root, name);
  const stat = await missing(() => fs.lstat(file));
  if (stat === null) return null;
  if (!stat.isSymbolicLink()) throw new Error('switch_pointer_not_symlink');
  const value = await fs.readlink(file);
  await validateTarget(root, value);
  const again = await fs.lstat(file);
  if (again.ino !== stat.ino || again.dev !== stat.dev) throw new Error('switch_pointer_changed');
  return { value, ino: stat.ino, dev: stat.dev };
}

function sameLink(a: Link, b: Link): boolean {
  return a === null ? b === null : b !== null && a.ino === b.ino && a.dev === b.dev && a.value === b.value;
}

async function syncDirectory(root: string): Promise<void> {
  const file = await fs.open(root, 'r');
  try {
    await file.sync();
  } finally {
    await file.close();
  }
}

async function changeLink(
  root: string,
  lock: string,
  name: string,
  expected: Link,
  value: string | null,
): Promise<Link> {
  if (!sameLink(await link(root, name), expected)) throw new Error('switch_pointer_changed');
  const destination = path.join(root, name);
  if (value === null) {
    if (expected !== null) await fs.unlink(destination);
  } else {
    await validateTarget(root, value);
    const temporary = path.join(lock, 'next');
    await fs.symlink(value, temporary);
    try {
      if (!sameLink(await link(root, name), expected)) throw new Error('switch_pointer_changed');
      await fs.rename(temporary, destination);
    } finally {
      await missing(() => fs.unlink(temporary));
    }
  }
  await syncDirectory(root);
  return link(root, name);
}

async function acquire(root: string): Promise<string> {
  const lock = path.join(root, '.switch-lock');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await fs.mkdir(lock, { mode: 0o700 });
      const owner = await fs.open(path.join(lock, 'owner'), 'wx', 0o600);
      try {
        await owner.writeFile(String(process.pid));
        await owner.sync();
      } finally {
        await owner.close();
      }
      await syncDirectory(root);
      return lock;
    } catch (error) {
      if (!hasCode(error, 'EEXIST') || attempt) throw error;
    }
    const stat = await fs.lstat(lock);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('switch_lock_invalid');
    assertOwner(stat, true);
    const ownerFile = path.join(lock, 'owner');
    const ownerStat = await missing(() => fs.lstat(ownerFile));
    if (ownerStat === null || !ownerStat.isFile() || ownerStat.isSymbolicLink() || ownerStat.size > 10)
      throw new Error('switch_lock_unverifiable');
    assertOwner(ownerStat, true);
    const owner = await fs.readFile(ownerFile, 'utf8');
    if (!/^[1-9][0-9]{0,9}$/.test(owner)) throw new Error('switch_lock_unverifiable');
    const pid = Number(owner);
    if (pid === process.pid) throw new Error('switch_busy');
    try {
      process.kill(pid, 0);
      throw new Error('switch_busy');
    } catch (error) {
      if (!hasCode(error, 'ESRCH')) throw error;
    }

    const claim = path.join(lock, 'recover');
    try {
      await fs.mkdir(claim, { mode: 0o700 });
    } catch (error) {
      if (hasCode(error, 'EEXIST')) throw new Error('switch_busy');
      throw error;
    }
    try {
      const again = await fs.lstat(lock);
      if (
        again.ino !== stat.ino ||
        again.dev !== stat.dev ||
        (await fs.readFile(path.join(lock, 'owner'), 'utf8')) !== owner
      )
        throw new Error('switch_lock_changed');
      const items = await fs.readdir(lock);
      if (items.some((name) => !['owner', 'next', 'journal', 'recover'].includes(name)))
        throw new Error('switch_lock_unverifiable');
      for (const name of ['next', 'journal']) {
        if (!items.includes(name)) continue;
        const entry = await fs.lstat(path.join(lock, name));
        if (name === 'next' ? !entry.isSymbolicLink() : !entry.isFile() || entry.isSymbolicLink())
          throw new Error('switch_lock_unverifiable');
        assertOwner(entry, name === 'journal');
        await fs.unlink(path.join(lock, name));
      }
      await fs.unlink(path.join(lock, 'owner'));
    } finally {
      await fs.rmdir(claim);
    }
    await fs.rmdir(lock);
  }
  throw new Error('switch_busy');
}

async function journal(root: string): Promise<SwitchJournal | null> {
  const file = path.join(root, '.switch-journal.json');
  const stat = await missing(() => fs.lstat(file));
  if (stat === null) return null;
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4096) throw new Error('switch_journal_invalid');
  assertOwner(stat, true);
  let value: unknown;
  try {
    value = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    throw new Error('switch_journal_invalid');
  }
  if (
    typeof value !== 'object' ||
    value === null ||
    !('format' in value) ||
    !('from' in value) ||
    !('to' in value) ||
    !('previous' in value)
  )
    throw new Error('switch_journal_invalid');
  if (
    Object.keys(value).sort().join(',') !== 'format,from,previous,to' ||
    value.format !== 1 ||
    !(value.from === null || typeof value.from === 'string') ||
    typeof value.to !== 'string' ||
    !(value.previous === null || typeof value.previous === 'string')
  )
    throw new Error('switch_journal_invalid');
  for (const target of [value.from, value.to, value.previous]) if (target !== null) await validateTarget(root, target);
  return { format: 1, from: value.from, to: value.to, previous: value.previous };
}

async function writeJournal(root: string, lock: string, row: SwitchJournal): Promise<void> {
  const temporary = path.join(lock, 'journal');
  const file = await fs.open(temporary, 'wx', 0o600);
  try {
    await file.writeFile(JSON.stringify(row));
    await file.sync();
  } finally {
    await file.close();
  }
  await fs.link(temporary, path.join(root, '.switch-journal.json'));
  await fs.unlink(temporary);
  await syncDirectory(root);
}

async function clearJournal(root: string): Promise<void> {
  await fs.unlink(path.join(root, '.switch-journal.json'));
  await syncDirectory(root);
}

async function recover(root: string, lock: string, row: SwitchJournal): Promise<void> {
  const current = await link(root, 'current');
  const previous = await link(root, 'previous');
  if ((current?.value ?? null) !== row.from && (current?.value ?? null) !== row.to)
    throw new Error('switch_recovery_conflict');
  if ((previous?.value ?? null) !== row.previous && (previous?.value ?? null) !== row.from)
    throw new Error('switch_recovery_conflict');
  if ((current?.value ?? null) !== row.from) await changeLink(root, lock, 'current', current, row.from);
  if ((previous?.value ?? null) !== row.previous) await changeLink(root, lock, 'previous', previous, row.previous);
  await clearJournal(root);
}

async function release(root: string, lock: string): Promise<void> {
  const entry = await missing(() => fs.lstat(path.join(lock, 'journal')));
  if (entry) {
    if (!entry.isFile() || entry.isSymbolicLink()) throw new Error('switch_lock_unverifiable');
    assertOwner(entry, true);
    await fs.unlink(path.join(lock, 'journal'));
  }
  await fs.unlink(path.join(lock, 'owner'));
  await fs.rmdir(lock);
  await syncDirectory(root);
}

export async function recoverSwitch(root: string): Promise<void> {
  await validateRoot(root);
  const lock = await acquire(root);
  try {
    const pending = await journal(root);
    if (pending) await recover(root, lock, pending);
  } finally {
    await release(root, lock);
  }
}

export async function switchRelease(
  root: string,
  target: string | 'rollback',
  probe: (dir: string) => Promise<void>,
  expectedCurrent?: string | null,
): Promise<{ current: string; previous: string | null }> {
  await validateRoot(root);
  const lock = await acquire(root);
  try {
    const pending = await journal(root);
    if (pending) await recover(root, lock, pending);
    const current = await link(root, 'current');
    const previous = await link(root, 'previous');
    if (expectedCurrent !== undefined && (current?.value ?? null) !== expectedCurrent)
      throw new Error('switch_stale_plan');
    const selected = target === 'rollback' ? previous?.value : target;
    if (!selected) throw new Error('switch_no_previous');
    await validateTarget(root, selected);
    if (selected === current?.value) throw new Error('switch_already_active');
    const row: SwitchJournal = {
      format: 1,
      from: current?.value ?? null,
      to: selected,
      previous: previous?.value ?? null,
    };
    await writeJournal(root, lock, row);
    let activated: Link | undefined;
    try {
      activated = await changeLink(root, lock, 'current', current, selected);
      await probe(selected);
      await validateTarget(root, selected);
      if (JSON.stringify(await journal(root)) !== JSON.stringify(row)) throw new Error('switch_journal_changed');
      if (!sameLink(await link(root, 'current'), activated)) throw new Error('switch_pointer_changed');
      await changeLink(root, lock, 'previous', previous, row.from);
      await clearJournal(root);
      return { current: selected, previous: row.from };
    } catch (error) {
      if (JSON.stringify(await journal(root)) !== JSON.stringify(row))
        throw new Error('switch_journal_changed', { cause: error });
      if (
        !sameLink(await link(root, 'current'), activated === undefined ? current : activated) ||
        !sameLink(await link(root, 'previous'), previous)
      )
        throw new Error('switch_recovery_conflict', { cause: error });
      await recover(root, lock, row);
      throw error;
    }
  } finally {
    await release(root, lock);
  }
}

export async function pointer(root: string, name: 'current' | 'previous') {
  return (await link(root, name))?.value ?? null;
}

export async function discardUnused(root: string, target: string, verify: (dir: string) => Promise<string>) {
  await validateRoot(root);
  const lock = await acquire(root);
  try {
    if (
      (await journal(root)) ||
      (await pointer(root, 'current')) === target ||
      (await pointer(root, 'previous')) === target
    )
      return;
    await validateTarget(root, target);
    const parent = path.dirname(target);
    if ((await fs.readdir(parent)).sort().join(',') !== 'receipt.json,thehivecomb') return;
    await verify(target);
    await fs.rm(target, { recursive: true });
    await fs.unlink(path.join(parent, 'receipt.json'));
    await fs.rmdir(parent);
  } finally {
    await release(root, lock);
  }
}
