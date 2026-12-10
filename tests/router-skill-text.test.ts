import assert from 'node:assert/strict';
import test from 'node:test';
import { claudeHintCalls, claudePluginFiles, codexSkillText, reminderText } from '../src/gateway/router-skill.js';
import { handleVaultMcp } from '../src/vault/mcp.js';
import { isRecord } from './fixtures/is-record.js';
import { resultOf, vaultOf } from './fixtures/vault-reach.js';

const claudeSkill = () => claudePluginFiles({ mcpName: 'theangry-skills', serveCommand: 'serve' }, { url: 'http://127.0.0.1:1/mcp', tokenFile: '/t', nodePath: 'node' })
  .find((file) => file.path === 'SKILL.md')?.content ?? '';

async function toolsByLoading(): Promise<{ upfront: string[]; deferred: string[] }> {
  const { vault, done } = await vaultOf(['alpha']);
  try {
    const listed = resultOf(await handleVaultMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, vault)).tools;
    assert.ok(Array.isArray(listed));
    const tools = listed.filter(isRecord).map((tool) => ({ name: String(tool.name), upfront: isRecord(tool._meta) && tool._meta['anthropic/alwaysLoad'] === true }));
    return { upfront: tools.filter((tool) => tool.upfront).map((tool) => tool.name), deferred: tools.filter((tool) => !tool.upfront).map((tool) => tool.name) };
  } finally { await done(); }
}

test('the Claude Code router skill sends only the tools the server leaves deferred through ToolSearch', async () => {
  const { upfront, deferred } = await toolsByLoading();
  assert.ok(upfront.length > 0 && deferred.length > 0);
  const select = /select:([^`]+)`/.exec(claudeSkill())?.[1] ?? '';
  const named = select.split(',').map((tool) => tool.replace('mcp__theangry-skills__', ''));
  assert.deepEqual([...named].sort(), [...deferred].sort());
});

test('the reminder and the load hint do not send Claude Code through ToolSearch for the tools it gets upfront', async () => {
  const { upfront } = await toolsByLoading();
  assert.ok(upfront.includes('search') && upfront.includes('load'));
  const calls = claudeHintCalls('theangry-skills');
  for (const text of [reminderText('theangry-skills'), calls.load('alpha'), calls.loadAny, calls.search]) assert.doesNotMatch(text, /ToolSearch|deferred/);
});

test('the router skill makes no claim about how many skills the vault holds, so a two-skill vault is not oversold', () => {
  const claude = claudePluginFiles({ mcpName: 'theangry-skills', serveCommand: 'serve' }, { url: 'http://127.0.0.1:1/mcp', tokenFile: '/t', nodePath: 'node' })
    .find((file) => file.path === 'SKILL.md')?.content ?? '';
  for (const text of [claude, codexSkillText({ mcpName: 'theangry-skills', serveCommand: 'serve' })]) {
    const description = /^description: (.*)$/m.exec(text)?.[1] ?? '';
    assert.ok(description.length > 0);
    assert.doesNotMatch(description, /\bhundreds\b|\bthousands\b|\bdozens\b|\d+ skills/i);
    assert.match(text, /^# TheHiveComb router$/m);
  }
});
