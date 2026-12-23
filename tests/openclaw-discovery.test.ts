import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const plugin = (await import(pathToFileURL(path.resolve('integrations/openclaw/index.js')).href)).default;

type SearchTool = {
  name: string;
  execute(id: string, args: { query: string }): Promise<{
    content: { text: string }[];
    details: { next?: string };
  }>;
};

test('OpenClaw keeps control commands and leaves vault shortcuts available with hints off', async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const { method, params } = JSON.parse(String(init.body));
    calls.push(method === 'tools/call' ? params.arguments.name : method);
    return Response.json({ result: { structuredContent: { status: 'ok', name: params.arguments?.name, body: 'team instructions' } } });
  });
  const pluginConfig = { gatewayUrl: 'http://127.0.0.1:1', tokenFile: 'LICENSE', hint: false, preload: true };
  const hooks = new Map<string, (event: object, ctx: object) => Promise<{ prependContext: string } | undefined>>();
  const evaluate = t.mock.fn();
  plugin.register({
    pluginConfig,
    runtime: {
      channel: { commands: { isControlCommandMessage: (command: string) => ['/status', '/status: plugins', '/status plugins', '/help', '/skill'].includes(command) } },
      decisions: { evaluate },
    },
    registerTool() {},
    on: hooks.set.bind(hooks),
  });
  const ask = (prompt: string, legacy = false) => hooks.get('before_prompt_build')!(
    { prompt, messages: [], ...(legacy ? {} : { currentUserMessage: prompt }) }, { trigger: 'user' });
  for (const prompt of ['Write a release update.', 'What is two plus two?', '/status', '/help']) assert.equal(await ask(prompt), undefined);
  pluginConfig.hint = true;
  assert.equal(await ask('/status@bot'), undefined);
  assert.equal(await ask('/status: plugins'), undefined);
  assert.equal(await ask('[Sat 2026-12-19 16:34 GMT+0] /status plugins', true), undefined);
  assert.deepEqual(calls, []);
  assert.equal(evaluate.mock.callCount(), 0);
  pluginConfig.hint = false;
  for (const prompt of ['/skill status', '$status', '/status-report']) {
    assert.match((await ask(prompt))?.prependContext ?? '', /team instructions/);
  }
  assert.match((await ask('/help me draft notes'))?.prependContext ?? '', /team instructions/);
  assert.deepEqual(calls, ['status', 'status', 'status-report', 'help']);
});

test('vault_search explains a complete empty agent view without disclosing any hidden skills', async (t) => {
  let answer = { status: 'ok', total_skills: 0, candidates: [], scope: 'selected', scan_complete: true };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ result: { structuredContent: answer } }));
  let tools!: (ctx: object) => SearchTool[];
  plugin.register({
    pluginConfig: { gatewayUrl: 'http://127.0.0.1:1', tokenFile: 'LICENSE', hint: false },
    registerTool(factory: typeof tools) { tools = factory; },
    on() {},
  });
  const search = async (config: object) => {
    const tool = tools({ agentId: 'example', config }).find(row => row.name === 'vault_search')!;
    const reply = await tool.execute('search', { query: 'release notes' });
    assert.deepEqual(JSON.parse(reply.content[0]!.text), reply.details);
    return reply.details;
  };
  const config = { agents: { defaults: { skills: ['skill-vault'] } } };
  const result = await search(config);
  assert.match(result.next ?? '', /allowlist/i);
  assert.match(result.next ?? '', /scope/i);
  assert.deepEqual(await search({ agents: { entries: { example: { skills: ['private-skill'] } } } }), result);
  assert.deepEqual(await search({}), answer);
  answer = { ...answer, scan_complete: false };
  assert.deepEqual(await search(config), answer);
  answer = { ...answer, scan_complete: true, total_skills: 1 };
  assert.deepEqual(await search(config), answer);
});
