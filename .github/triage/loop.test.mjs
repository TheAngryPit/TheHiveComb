import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execute, message } from './loop.mjs';

const output =
  JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'private analysis' } }) +
  '\n' +
  JSON.stringify({ type: 'turn.completed' });
function harness(items, failAck = false) {
  const dir = mkdtempSync(join(tmpdir(), 'triage-loop-test-'));
  let models = 0,
    acks = 0;
  const snapshot = JSON.stringify({ repo: 'test/repo', items, next: { cutoff: 't', seen: {} } });
  const run = (bin, args, options = {}) => {
    if (bin === 'gh') {
      if (args.at(-1) === 'repos/test/repo') return '{"private":false}';
      if (args.includes('--slurp')) return '[[]]';
      return JSON.stringify({ title: 'issue', body: 'text' });
    }
    if (bin === 'codex') {
      models++;
      assert.equal(options.env.GH_TOKEN, undefined);
      assert.ok(options.cwd.endsWith('/.model-work'));
      return output;
    }
    if (args.includes('--ack')) {
      acks++;
      if (failAck) {
        failAck = false;
        throw new Error('ack failed');
      }
      writeFileSync(join(dir, 'state.json'), JSON.stringify({ cutoff: 't', seen: {}, repo: 'test/repo' }));
      return '';
    }
    return snapshot;
  };
  return {
    dir,
    run,
    counts: () => [models, acks],
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}
test('empty delta calls no model', () => {
  let h = harness([]);
  try {
    assert.equal(execute('test/repo', h.dir, { run: h.run }), 'no changes');
    assert.deepEqual(h.counts(), [0, 1]);
  } finally {
    h.cleanup();
  }
});
test('change saves private report before ack and resumes safely after failure', () => {
  let h = harness([{ kind: 'issue', id: 1 }], true);
  try {
    assert.throws(() => execute('test/repo', h.dir, { run: h.run }), /ack failed/);
    assert.ok(readdirSync(h.dir).some((x) => x.startsWith('report-')));
    execute('test/repo', h.dir, { run: h.run });
    assert.deepEqual(h.counts(), [1, 2]);
    assert.equal(
      readFileSync(
        join(
          h.dir,
          readdirSync(h.dir).find((x) => x.startsWith('report-')),
        ),
        'utf8',
      ),
      'private analysis',
    );
  } finally {
    h.cleanup();
  }
});
test('refuses private repository, bad name and model tool use', () => {
  let h = harness([]);
  try {
    assert.throws(() => execute('../other', h.dir, { run: h.run }));
    assert.throws(() => execute('test/repo', h.dir, { run: () => '{"private":true}' }), /public/);
    assert.throws(
      () => message(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution' } })),
      /tool/,
    );
    assert.throws(() => message('{"type":"turn.failed"}'), /failed/);
  } finally {
    h.cleanup();
  }
});
test('large snapshots create bounded reports and resume failed chunks', () => {
  const h = harness(Array.from({ length: 12 }, (_, i) => ({ kind: 'issue', id: i + 1 })));
  let modelCalls = 0,
    failed = false;
  const run = (bin, args, options) => {
    if (bin === 'codex') {
      modelCalls++;
      if (modelCalls === 2 && !failed) {
        failed = true;
        throw new Error('model failed');
      }
    }
    return h.run(bin, args, options);
  };
  try {
    assert.throws(() => execute('test/repo', h.dir, { run }), /model failed/);
    assert.equal(readdirSync(h.dir).filter((x) => x.startsWith('report-')).length, 1);
    execute('test/repo', h.dir, { run });
    assert.equal(modelCalls, 4);
    assert.equal(readdirSync(h.dir).filter((x) => x.startsWith('report-')).length, 3);
    assert.equal(h.counts()[1], 1);
  } finally {
    h.cleanup();
  }
});
test('deleted item becomes unavailable while other API errors stop processing', () => {
  const h = harness([{ kind: 'issue', id: 1 }]);
  let gotInput = '';
  const run = (bin, args, options) => {
    if (bin === 'gh' && args.at(-1) === 'repos/test/repo/issues/1') {
      const e = new Error('request failed');
      e.stderr = 'Not Found (HTTP 404)';
      throw e;
    }
    if (bin === 'codex') gotInput = options.input;
    return h.run(bin, args, options);
  };
  try {
    execute('test/repo', h.dir, { run });
    assert.match(gotInput, /"unavailable":true/);
  } finally {
    h.cleanup();
  }
  const other = harness([{ kind: 'issue', id: 1 }]);
  try {
    assert.throws(
      () =>
        execute('test/repo', other.dir, {
          run: (bin, args, options) => {
            if (bin === 'gh' && args.at(-1) === 'repos/test/repo/issues/1') throw new Error('HTTP 403');
            return other.run(bin, args, options);
          },
        }),
      /403/,
    );
    assert.equal(other.counts()[1], 0);
  } finally {
    other.cleanup();
  }
});

test('a busy inbox resumes next run without charging for finished batches', () => {
  const h = harness(Array.from({ length: 16 }, (_, i) => ({ kind: 'issue', id: i + 1 })));
  try {
    assert.equal(execute('test/repo', h.dir, { run: h.run }), 'more items pending');
    assert.deepEqual(h.counts(), [3, 0]);
    execute('test/repo', h.dir, { run: h.run });
    assert.deepEqual(h.counts(), [4, 1]);
  } finally {
    h.cleanup();
  }
});

test('a follow-up at a page boundary includes the newest comments and marks omissions', () => {
  const h = harness([{ kind: 'issue', id: 60 }]);
  let detail;
  function run(bin, args, options) {
    if (bin === 'gh' && args.at(-1).endsWith('/issues/60')) return '{"comments":101}';
    if (bin === 'gh' && args.at(-1).includes('/comments?')) {
      if (args.at(-1).endsWith('page=2')) return '[{"body":"latest reply"}]';
      return JSON.stringify(Array.from({ length: 100 }, (_, i) => ({ body: String(i) })));
    }
    if (bin === 'codex') detail = JSON.parse(options.input.trim().split('\n').at(-1))[0];
    return h.run(bin, args, options);
  }
  try {
    execute('test/repo', h.dir, { run });
    assert.equal(detail.comments.length, 20);
    assert.equal(detail.comments.at(-1).body, 'latest reply');
    assert.equal(detail.comments[0].body, '81');
    assert.equal(detail.earlierCommentsOmitted, true);
  } finally {
    h.cleanup();
  }
});
