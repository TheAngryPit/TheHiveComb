import { readFileSync } from 'node:fs';
import { buildPreloadRequest, decidePreload } from '../../dist/src/gateway/preload.js';
import { bm25Index, bm25Search, loadSuite } from './lib.mjs';

export function historyIndex() {
  const rows = readFileSync(new URL('runs/v4.dev.jsonl', import.meta.url), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const picks = new Map(rows.map(row => [row.id, row.chosen]));
  return bm25Index(loadSuite('dev').tasks.map(({id, prompt}) => ({ name: id, full: prompt, pick: picks.get(id) })));
}

export async function fanout({ task, skills, history, jev }) {
  const allowed = new Set(skills.map(s => s.name));
  const request = buildPreloadRequest(task.prompt, skills);
  const leads = new Set();
  for (const { skill } of bm25Search(history, task.prompt, 8)) {
    if (skill.name !== task.id && skill.full !== task.prompt && allowed.has(skill.pick)) leads.add(skill.pick);
    if (leads.size === 2) break;
  }
  request.questions.perform = {
    type: 'noul',
    instructions: 'Does the user request that the agent perform a procedure?',
    criteria: { true: 'The request asks for work to be carried out.', false: 'Only explain, define, discuss or quote a procedure.' },
  };
  const names = [...leads];
  names.forEach((name, i) => {
    request.questions['candidate_' + i] = {
      type: 'noul',
      instructions: 'Does the requested operation match the scope of this procedure?',
      criteria: { true: request.state.skills[name], false: 'Different operation, excluded use, or a request for explanation only.' },
    };
  });
  const reply = await jev.evaluate(request);
  if (reply.status !== 'ok') return { error: reply.reason };
  const { answers, model } = reply.result;
  const base = decidePreload(answers, allowed);
  const probability = id => {
    const p = answers[id]?.probabilityTrue;
    return Number.isFinite(p) && p >= 0 && p <= 1 ? p : null;
  };
  const perform = probability('perform');
  const matches = names.map((name, i) => ({ name, fit: probability('candidate_' + i) }));
  const endorsed = matches.filter(m => m.fit >= 0.7);
  const agreement = perform >= 0.7 && matches.every(m => m.fit !== null) && endorsed.length === 1 && endorsed[0].name === base.skill;
  return { chosen: base.skill, why: base.why, model, shadow: { perform, matches, agreement } };
}
