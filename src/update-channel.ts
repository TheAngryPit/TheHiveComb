import { isReleaseVersion, updatePlan } from './update.js';

export function compareVersions(left: string, right: string): number {
  function parts(version: string) {
    if (!isReleaseVersion(version)) throw new Error('invalid_release_version');
    const [base, tag = 'stable'] = version.split('-');
    const [phase, ...numbers] = tag.split('.');
    return [...base!.split('.').map(BigInt), BigInt(['alpha', 'beta', 'rc', 'stable'].indexOf(phase!)), ...numbers.map(BigInt)];
  }
  const a = parts(left), b = parts(right);
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1;
  return Math.sign(a.length - b.length);
}

function record(x: unknown): x is Record<string, unknown> {
  return x !== null && typeof x === 'object';
}

export function chooseRelease(
  rows: unknown,
  channel: string,
  platform = process.platform,
  arch = process.arch,
): string {
  if (!['stable', 'beta'].includes(channel)) throw new Error('invalid_update_channel');
  if (!Array.isArray(rows)) throw new Error('invalid_release_feed');
  let latest: { version: string; ready: boolean } | undefined;
  for (const row of rows) {
    if (!record(row) || typeof row.tag_name !== 'string' || typeof row.draft !== 'boolean')
      throw new Error('invalid_release_feed');
    if (row.draft || !row.tag_name.startsWith('v') || !isReleaseVersion(row.tag_name.slice(1)) || /-(?!beta\.)/.test(row.tag_name)) continue;
    if (channel === 'stable' && (row.tag_name.includes('-') || row.prerelease !== false)) continue;
    const { version, asset } = updatePlan(row.tag_name.slice(1), platform, arch);
    if (latest && compareVersions(version, latest.version) <= 0) continue;
    const files = row.assets;
    const ready =
      Array.isArray(files) &&
      [asset, asset + '.sig'].every((name) =>
        files.some((x) => record(x) && x.name === name && x.state === 'uploaded'),
      );
    latest = { version, ready };
  }
  if (!latest) throw new Error('no_release_on_channel');
  if (!latest.ready) throw new Error('release_incomplete');
  return latest.version;
}

export async function latestRelease(channel: string): Promise<string> {
  const response = await fetch('https://api.github.com/repos/TheAngryPit/TheHiveComb/releases?per_page=100', {
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: { 'user-agent': 'thehivecomb-update', accept: 'application/vnd.github+json' },
  });
  if (!response.ok || !response.body || response.headers.get('link')?.includes('rel="next"'))
    throw new Error('incomplete_release_feed');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 8 * 1024 * 1024) throw new Error('release_feed_too_large');
    chunks.push(chunk);
  }
  return chooseRelease(JSON.parse(Buffer.concat(chunks).toString()), channel);
}
