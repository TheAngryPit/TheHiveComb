import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const plugin = (await import(pathToFileURL(path.resolve('integrations/openclaw/index.js')).href)).default;

test('discovery guidance distinguishes work replies from casual chat and searches during planning', async () => {
  let guidance = '';
  let tools!: (ctx: object) => SearchTool[];
  plugin.register({
    pluginConfig: { hint: false },
    registerTool(factory: typeof tools, options: { promptGuidance: string }) { tools = factory; guidance = options.promptGuidance; },
    on() {},
  });
  const router = await readFile('integrations/openclaw/skills/skill-vault/SKILL.md', 'utf8');
  const search = tools({}).find(row => row.name === 'vault_search')!;
  for (const text of [guidance, router]) {
    assert.match(text, /repl(?:y|ies)/i);
    assert.match(text, /(?:before|now).*?(?:answer|respond)/i);
    assert.match(text, /casual (?:chat|conversation)/i);
    assert.match(text, /read.only/i);
    assert.match(text, /English synonym/i);
    assert.match(text, /(?:discover|discovery).*?vault_search.*?vault_load/i);
  }
  assert.match(search.description, /English synonym/i);
  assert.match(search.description, /repl(?:y|ies)/i);
});

type SearchTool = {
  name: string;
  description: string;
  execute(id: string, args: { query?: string; name?: string }): Promise<{
    content: { text: string }[];
    details: { next?: string; application_guidance?: string };
  }>;
};

test('review the fit only with search results, with no automatic second call', async (t) => {
  const answer = { status: 'ok', total_skills: 2, candidates: [{ name: 'unrelated', description: 'Unrelated work' }], remaining: 0 };
  let payload: object = answer;
  const calls = t.mock.method(globalThis, 'fetch', async () => Response.json({ result: { structuredContent: payload } }));
  let tools!: (ctx: object) => SearchTool[];
  let guidance = '';
  plugin.register({
    pluginConfig: { gatewayUrl: 'http://127.0.0.1:1', tokenFile: 'LICENSE', hint: false },
    registerTool(factory: typeof tools, options: { promptGuidance: string }) { tools = factory; guidance = options.promptGuidance; },
    on() {},
  });
  const tool = tools({ agentId: 'example' }).find(row => row.name === 'vault_search')!;
  const reply = await tool.execute('lookup', { query: 'incident investigation' });
  assert.deepEqual(JSON.parse(reply.content[0]!.text), reply.details);
  const { next, ...unchanged } = reply.details;
  assert.deepEqual(unchanged, answer);
  assert.match(next ?? '', /description.*task/i);
  assert.match(next ?? '', /unnamed.*first.*once.*separate.*category nouns.*split compounds.*English synonym/i);
  assert.match(next ?? '', /stop/i);
  for (const text of [guidance, tool.description]) assert.doesNotMatch(text, /retry once|reformulate/i);
  assert.equal(calls.mock.callCount(), 1);
  payload = { ...answer, next: 'existing guidance' };
  assert.deepEqual((await tool.execute('lookup', { query: 'incident investigation' })).details, payload);
  payload = answer;
  assert.deepEqual((await tool.execute('lookup', { query: 'Unrelated' })).details, answer);
  assert.deepEqual((await tool.execute('lookup', { query: 'Unrelated work' })).details, answer);
  payload = { ...answer, total_skills: 1 };
  assert.deepEqual((await tool.execute('lookup', { query: 'incident investigation' })).details, payload);
  assert.equal(calls.mock.callCount(), 5);
});

test('partial nonempty searches explain the incomplete scan without retrying', async (t) => {
  const partial = { status: 'ok', scan_complete: false, candidates: [{ name: 'candidate' }] };
  let answer: object = partial;
  const calls = t.mock.method(globalThis, 'fetch', async () => Response.json({ result: { structuredContent: answer } }));
  let tools!: (ctx: object) => SearchTool[];
  plugin.register({
    pluginConfig: { gatewayUrl: 'http://127.0.0.1:1', tokenFile: 'LICENSE', hint: false },
    registerTool(factory: typeof tools) { tools = factory; },
    on() {},
  });
  const search = tools({}).find(row => row.name === 'vault_search')!;
  const result = await search.execute('lookup', { query: 'incident' });
  assert.match(result.details.next ?? '', /incomplete/i);
  assert.match(result.details.next ?? '', /(?:do not|don't).*reformulat/i);
  assert.match(result.details.next ?? '', /(?:do not|don't).*infer.*absence/i);
  assert.match(result.details.next ?? '', /clear\W+match/i);
  const { next, ...unchanged } = result.details;
  assert.deepEqual(unchanged, partial);
  for (answer of [
    { ...partial, next: 'existing guidance' },
    { ...partial, candidates: [] },
    { ...partial, candidates: null },
    { ...partial, status: 'unavailable' },
    { ...partial, scan_complete: true },
  ]) assert.deepEqual((await search.execute('lookup', { query: 'incident' })).details, answer);
  assert.equal(calls.mock.callCount(), 6);
});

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
  answer = { ...answer, total_skills: 1 };
  assert.deepEqual(await search(config), answer);
});

test('a complete search miss in a visible vault suggests one reformulation without retrying', async (t) => {
  const miss = { status: 'ok', total_skills: 3, candidates: [], remaining: 0 };
  let reply: object = miss;
  const calls = t.mock.method(globalThis, 'fetch', async () => Response.json({ result: { structuredContent: reply } }));
  let tools!: (ctx: object) => SearchTool[];
  plugin.register({
    pluginConfig: { gatewayUrl: 'http://127.0.0.1:1', tokenFile: 'LICENSE', hint: false },
    registerTool(factory: typeof tools) { tools = factory; },
    on() {},
  });
  const tool = tools({ agentId: 'example' }).find(row => row.name === 'vault_search')!;
  const search = async () => (await tool.execute('lookup', { query: 'unexpected shutdown' })).details;
  assert.match((await search()).next ?? '', /unnamed.*first.*once.*separate.*category nouns.*split compounds.*short English synonym.*stop/i);
  assert.equal(calls.mock.callCount(), 1);
  for (reply of [
    { ...miss, next: 'existing guidance' },
    { ...miss, total_skills: 0 },
    { ...miss, remaining: 1 },
    { ...miss, scan_complete: false },
    { ...miss, status: 'unavailable' },
    { ...miss, candidates: [{ name: 'recovery' }] },
    { ...miss, candidates: null },
  ]) assert.deepEqual(await search(), reply);
});

test('the deferred lookup example dispatches one search without reading a skill or calling a selector', async (t) => {
  const calls: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const { method, params } = JSON.parse(String(init.body));
    calls.push([method, params.name, params.arguments]);
    return Response.json({ result: { structuredContent: { status: 'ok', candidates: [] } } });
  });
  let guidance = '';
  let tools!: (ctx: object) => SearchTool[];
  plugin.register({
    pluginConfig: { gatewayUrl: 'http://127.0.0.1:1', tokenFile: 'LICENSE', hint: false },
    registerTool(factory: typeof tools, options: { promptGuidance: string }) {
      tools = factory;
      guidance = options.promptGuidance;
    },
    on() {},
  });
  const sample = guidance.match(/dispatch_action[^{]*(\{.*\})/)?.[1];
  assert.ok(sample, 'deferred discovery needs both the action ID and its arguments');
  const { id, args } = JSON.parse(sample);
  assert.equal(id, 'vault_search');
  assert.match(args.query, /\S/);
  const tool = tools({ agentId: 'example' }).find(row => row.name === id)!;
  await tool.execute('lookup', { ...args, query: 'incident investigation' });
  assert.deepEqual(calls, [['tools/call', 'search', { query: 'incident investigation' }]]);
  assert.match(guidance, /native/i);
  assert.match(guidance, /diagnos/i);
  assert.match(guidance, /read.only/i);
  assert.match(guidance, /avoid tools or reads/i);
});

test('a successful skill load reminds the agent to apply the procedure within the user request', async (t) => {
  const loaded = { status: 'ok', name: 'announcement', body: 'First establish the release window.', next: 'existing gateway guidance' };
  let payload: object = loaded;
  const calls = t.mock.method(globalThis, 'fetch', async () => Response.json({ result: { structuredContent: payload } }));
  let tools!: (ctx: object) => SearchTool[];
  plugin.register({
    pluginConfig: { gatewayUrl: 'http://127.0.0.1:1', tokenFile: 'LICENSE', hint: false },
    registerTool(factory: typeof tools) { tools = factory; },
    on() {},
  });
  const load = tools({}).find(row => row.name === 'vault_load')!;
  const reply = await load.execute('load', { name: 'announcement' });
  const { application_guidance, ...unchanged } = reply.details;
  assert.deepEqual(unchanged, loaded);
  assert.match(application_guidance ?? '', /first.*step.*before.*draft/i);
  assert.match(application_guidance ?? '', /user.*request/i);
  assert.match(application_guidance ?? '', /authori[sz]/i);
  assert.match(application_guidance ?? '', /(?:unknown|missing).*?(?:ask|clarif)/i);
  assert.match(application_guidance ?? '', /required.*?missing.*?ask.*?wait.*?before.*?(?:partial|example).*?draft/i);
  assert.match(application_guidance ?? '', /(?:first.step|planning).*?(?:do not|don't|without).*?draft/i);
  assert.deepEqual(JSON.parse(reply.content[0]!.text), reply.details);
  for (payload of [
    { ...loaded, status: 'unavailable' },
    { ...loaded, body: '' },
    { status: 'ok', name: 'announcement', next: 'partial read' },
    { ...loaded, scan_complete: false },
  ]) assert.deepEqual((await load.execute('load', { name: 'announcement' })).details, payload);
  assert.equal(calls.mock.callCount(), 5);
});
