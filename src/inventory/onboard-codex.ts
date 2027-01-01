import { spawn } from 'node:child_process';
import path from 'node:path';
import { realpath, stat } from 'node:fs/promises';

export type CodexSkill = { name: string; status: 'listed' | 'eligible' | 'blocked' };
export type CodexCatalog = { agent: string; skills: CodexSkill[] };

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseResult(value: unknown, project: string): CodexCatalog {
  if (!object(value) || !Array.isArray(value.data) || value.data.length !== 1) throw new Error('codex_catalog_invalid');
  const row: unknown = value.data[0];
  if (!object(row) || row.cwd !== project || !Array.isArray(row.skills) || !Array.isArray(row.errors) || row.errors.length) {
    throw new Error('codex_catalog_incomplete');
  }
  const skills: CodexSkill[] = row.skills.map((skill: unknown) => {
    if (!object(skill) || typeof skill.name !== 'string' || !skill.name || typeof skill.enabled !== 'boolean') {
      throw new Error('codex_catalog_invalid');
    }
    return { name: skill.name, status: skill.enabled ? 'listed' : 'blocked' };
  });
  return { agent: `codex:project:${project}`, skills };
}

export async function codexCatalog(project: string, bin = 'codex'): Promise<CodexCatalog> {
  const cwd = await realpath(path.resolve(project));
  if (!(await stat(cwd)).isDirectory()) throw new Error('codex_project_not_directory');
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['app-server', '--listen', 'stdio://'], { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let buffer = '';
    let state: 'initialize' | 'list' | 'done' = 'initialize';
    let pending: CodexCatalog | undefined;
    let failure: Error | undefined;
    const kill = setTimeout(() => { failure = new Error('codex_catalog_timeout'); child.kill('SIGKILL'); }, 15_000);
    const finish = (error?: Error, value?: CodexCatalog) => {
      if (state === 'done') return;
      state = 'done';
      failure = error;
      pending = value;
      child.stdin.end();
      child.kill('SIGTERM');
    };
    child.on('error', () => finish(new Error('codex_catalog_start_failed')));
    child.on('close', () => {
      clearTimeout(kill);
      if (failure) reject(failure);
      else if (pending) resolve(pending);
      else reject(new Error('codex_catalog_closed'));
    });
    child.stderr.resume();
    child.stdin.on('error', () => finish(new Error('codex_catalog_input_failed')));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (state === 'done') return;
      buffer += chunk;
      if (Buffer.byteLength(buffer) > 4_000_000) { finish(new Error('codex_catalog_too_large')); return; }
      let newline;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        let msg: unknown;
        try { msg = JSON.parse(line); } catch { finish(new Error('codex_catalog_invalid_json')); return; }
        if (!object(msg)) { finish(new Error('codex_catalog_invalid')); return; }
        if (state === 'initialize' && msg.id === 1) {
          if (msg.error || !object(msg.result)) { finish(new Error('codex_initialize_failed')); return; }
          state = 'list';
          child.stdin.write(JSON.stringify({ method: 'initialized', params: {} }) + '\n');
          child.stdin.write(JSON.stringify({ id: 2, method: 'skills/list', params: { cwds: [cwd], forceReload: true } }) + '\n');
        } else if (state === 'list' && msg.id === 2) {
          if (msg.error) { finish(new Error('codex_catalog_failed')); return; }
          try { finish(undefined, parseResult(msg.result, cwd)); } catch (error) {
            finish(error instanceof Error ? error : new Error('codex_catalog_invalid'));
          }
        }
      }
    });
    child.stdin.write(JSON.stringify({ id: 1, method: 'initialize', params: { clientInfo: { name: 'thehivecomb-onboard', version: '1' }, capabilities: {} } }) + '\n');
  });
}
