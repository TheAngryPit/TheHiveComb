import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { claudePluginFiles, codexPromptHook, defaultMcpName } from '../src/gateway/router-skill.js';
import { callTool, cli, post, rpc } from './fixtures/gateway.js';
import { withGateway } from './fixtures/preload-env.js';

const targets = { codex: 'zz-tail-codex-skill', claude: 'zz-tail-claude-skill' } as const;

async function runHook(script: string, fileName: string, root: string, prompt: string): Promise<string> {
  const file = path.join(root, `hook-${fileName}.mjs`);
  await fs.writeFile(file, script, { mode: 0o600 });
  const child = spawn(process.execPath, [file], {
    env: { PATH: process.env.PATH ?? '', HOME: root, CLAUDE_PLUGIN_ROOT: root },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const exit = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  child.stdin.end(JSON.stringify({ prompt }));
  assert.equal(await exit, 0, stderr);
  assert.equal(stderr, '');
  return stdout;
}

test('Codex and Claude hooks load named skills omitted from a 353-skill catalog', async () => {
  await withGateway({ answer: { pick: 'alpha-design' }, preload: false, before: async ({ vault }) => {
    for (let i = 0; i < 349; i += 1) {
      const name = `fixture-${String(i).padStart(3, '0')}`;
      const dir = path.join(vault, name);
      await fs.mkdir(dir);
      await fs.writeFile(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: Synthetic fixture skill ${i}\n---\n# ${name}\n`);
    }
    for (const name of Object.values(targets)) {
      const dir = path.join(vault, name);
      await fs.mkdir(dir);
      await fs.writeFile(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: Synthetic tail skill for explicit shortcut testing\n---\n# ${name}\nBODY-${name}\n`);
    }
  } }, async (env) => {
    const listed = await post(env.port, rpc('skills/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } }), { token: env.tokens.claude });
    const visible = listed.json.result.skills.map((skill: { frontmatter: { name: string } }) => skill.frontmatter.name);
    assert.equal(visible.length, 100);
    for (const name of Object.values(targets)) assert.equal(visible.includes(name), false, `${name} is beyond Claude's native list cap`);

    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'native-pressure-'));
    try {
      for (const [host, prompt] of [['codex', `$${targets.codex}`], ['claude', `/${targets.claude}`]] as const) {
        const tokenFile = path.join(root, `${host}.token`);
        await fs.writeFile(tokenFile, `${env.tokens[host]}\n`, { mode: 0o600 });
        const hook = { url: `http://127.0.0.1:${env.port}/mcp`, tokenFile, nodePath: process.execPath };
        const hookScript = host === 'codex'
          ? codexPromptHook(defaultMcpName, hook, 'unused.mjs').script
          : claudePluginFiles({ mcpName: defaultMcpName, serveCommand: 'serve' }, hook).find((file) => file.path === 'hooks/hint.mjs')!.content;
        const output = await runHook(hookScript, host, root, prompt);
        const context = JSON.parse(output).hookSpecificOutput.additionalContext;
        assert.match(context, new RegExp(targets[host]));
        const load = await callTool(env.port, env.tokens[host], 'load', { name: prompt });
        assert.equal(load.status, 200);
        const content = load.json.result.structuredContent;
        assert.equal(content.status, 'ok');
        assert.match(content.body, new RegExp(`BODY-${targets[host]}`));

        const crossHostSyntax = host === 'codex' ? `/${targets[host]}` : `$${targets[host]}`;
        const crossHint = await env.hint({ message: crossHostSyntax, trigger: 'user' }, host);
        assert.deepEqual({ action: crossHint.action, why: crossHint.why }, { action: 'hint', why: 'shortcut' });

        for (let i = 287; i < 349; i++) {
          const name = 'fixture-' + i;
          const hint = await env.hint({ message: prompt[0] + name, trigger: 'user' }, host);
          assert.equal(hint.skill, name);
          assert.equal(hint.why, 'shortcut');
        }
        const missingPrompt = host === 'codex' ? '$not-in-the-vault' : '/not-in-the-vault';
        const missingHint = await env.hint({ message: missingPrompt, trigger: 'user' }, host);
        assert.deepEqual({ action: missingHint.action, why: missingHint.why }, { action: 'quiet', why: 'unknown_shortcut' });
        assert.equal(await runHook(hookScript, host, root, missingPrompt), '');

        assert.equal(cli(['scope', '--gateway-dir', env.gatewayDir, '--harness-id', env.ids[host], '--action', 'set', '--skill', 'alpha-design', '--apply']).exit, 0);
        const deniedHint = await env.hint({ message: prompt, trigger: 'user' }, host);
        assert.deepEqual({ action: deniedHint.action, why: deniedHint.why }, { action: 'quiet', why: 'unknown_shortcut' });
        assert.equal(await runHook(hookScript, host, root, prompt), '');
      }

      const missing = await callTool(env.port, env.tokens.codex, 'load', { name: '$not-in-the-vault' });
      assert.equal(missing.json.result.structuredContent.status, 'not_found');
      assert.equal(missing.json.result.structuredContent.reason, 'unknown_name');
      const denied = await callTool(env.port, '0'.repeat(64), 'load', { name: targets.codex });
      assert.equal(denied.status, 401);
      assert.equal(denied.json.reason, 'token_required');
      assert.equal(env.model.seen.length, 0, 'explicit shortcuts, including missing names, do not consult the decision model');
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
