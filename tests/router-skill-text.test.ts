import assert from 'node:assert/strict';
import test from 'node:test';
import { claudePluginFiles, codexSkillText } from '../src/gateway/router-skill.js';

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
