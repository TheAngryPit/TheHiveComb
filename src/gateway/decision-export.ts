import type { DatabaseSync } from "node:sqlite";
import type { DecisionInference } from "./decision-inference.js";

export type DecisionOrigin = "unknown" | "test" | "work";

export function hasDecisions(db: DatabaseSync): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='decision_measurement'").get();
}

export function recordDecision(db: DatabaseSync, event: DecisionInference, origin: DecisionOrigin, at: number) {
  if (!hasDecisions(db))
    db.exec(`CREATE TABLE IF NOT EXISTS decision_measurement (
    at INTEGER NOT NULL, host TEXT NOT NULL, origin TEXT NOT NULL, stage TEXT NOT NULL,
    outcome TEXT NOT NULL, calls INTEGER, attempts INTEGER, failed INTEGER, input INTEGER, output INTEGER,
    cached INTEGER, suppressed INTEGER, scored INTEGER, timed_out INTEGER, known_input INTEGER, input_responses INTEGER, known_output INTEGER, output_responses INTEGER);
    CREATE INDEX IF NOT EXISTS decision_at ON decision_measurement(at)`);
  db.prepare("INSERT INTO decision_measurement VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(
    at,
    event.host,
    origin,
    event.stage,
    event.outcome,
    event.logicalCalls,
    event.attempts,
    event.failed,
    event.inputTokens,
    event.outputTokens,
    event.cached === null ? null : Number(event.cached),
    event.suppressed === null ? null : Number(event.suppressed),
    Number(event.scored),
    Number(event.timedOut),
    event.observed.input,
    event.observed.inputResponses,
    event.observed.output,
    event.observed.outputResponses,
  );
}

const empty = () => ({ hintDecisions: 0, logicalCalls: 0 });
const measuredZero = (): number | null => 0;
const amount = (): number | null => null;
const observed = () => ({
  attempts: amount(),
  failed: amount(),
  input: amount(),
  inputResponses: 0,
  output: amount(),
  outputResponses: 0,
});
const counter = () => ({
  ...empty(),
  quietCalls: 0,
  quietDecisions: 0,
  zeroCallRows: 0,
  preloadEvaluations: 0,
  preloadScored: 0,
  preloadTimeouts: 0,
  preloadDelivered: 0,
  route: null,
  byOrigin: { work: empty(), test: empty(), unknown: empty() },
  breakdown: {
    coverage: "partial",
    observedByOrigin: { work: observed(), test: observed(), unknown: observed() },
    decisions: { hint: 0, search: 0, quiet: 0, error: 0 },
    calls: { hint: 0, search: 0, quiet: 0, unknownDecisions: 0 },
    httpAttempts: measuredZero(),
    failedRequests: measuredZero(),
    tokens: { input: measuredZero(), output: measuredZero() },
    deterministic: 0,
    cacheHits: 0,
    suppressed: 0,
    preload: { selected: 0, delivered: 0 },
    reads: { native: 0, vault: 0 },
    used: { throughComb: null, natively: null, afterQuiet: null },
  },
});
function add(n: number | null, v: unknown) {
  return n !== null && typeof v === "number" && v >= 0 && Number.isSafeInteger(n + v) ? n + v : null;
}

export function readDecisions(db: DatabaseSync, start: number, end: number) {
  if (!hasDecisions(db)) return null;
  const hosts = new Map<string, ReturnType<typeof counter>>();
  let attempts: number | null = 0,
    input: number | null = 0,
    cacheHits = 0;
  for (const r of db.prepare("SELECT * FROM decision_measurement WHERE at>=? AND at<?").iterate(start, end)) {
    if (r.host !== "openclaw" && r.host !== "claude" && r.host !== "codex" && r.host !== "other") continue;
    const row = hosts.get(r.host) ?? counter();
    hosts.set(r.host, row);
    const b = row.breakdown;
    const source = r.origin === "test" || r.origin === "work" ? r.origin : "unknown";
    const observed = b.observedByOrigin[source];
    if (typeof r.attempts === "number") observed.attempts = add(observed.attempts ?? 0, r.attempts);
    if (typeof r.failed === "number") observed.failed = add(observed.failed ?? 0, r.failed);
    if (r.input_responses) observed.input = add(observed.input ?? 0, r.known_input);
    observed.inputResponses += Number(r.input_responses);
    if (r.output_responses) observed.output = add(observed.output ?? 0, r.known_output);
    observed.outputResponses += Number(r.output_responses);
    b.httpAttempts = add(b.httpAttempts, r.attempts);
    b.failedRequests = add(b.failedRequests, r.failed);
    b.tokens.input = add(b.tokens.input, r.input);
    b.tokens.output = add(b.tokens.output, r.output);
    attempts = add(attempts, r.attempts);
    input = add(input, r.input);
    if (r.cached === 1) {
      b.cacheHits++;
      cacheHits++;
    }
    if (r.suppressed === 1) b.suppressed++;
    if (r.stage === "shortcut") {
      b.deterministic++;
      continue;
    }
    if (r.stage === "preload") {
      row.preloadEvaluations++;
      if (r.scored === 1) row.preloadScored++;
      if (r.timed_out === 1) row.preloadTimeouts++;
      if (r.outcome === "selected") {
        row.preloadDelivered++;
        b.preload.selected++;
      }
      continue;
    }
    if (r.outcome === "unavailable") b.decisions.error++;
    if (typeof r.calls !== "number") {
      b.calls.unknownDecisions++;
      continue;
    }
    if (r.calls === 0) {
      row.zeroCallRows++;
      continue;
    }
    if (r.outcome !== "quiet" && r.outcome !== "selected" && r.outcome !== "search") continue;
    const action = r.outcome === "selected" ? "hint" : r.outcome;
    b.decisions[action]++;
    b.calls[action] += r.calls;
    const origin = row.byOrigin[source];
    for (const target of [row, origin]) {
      target.hintDecisions++;
      target.logicalCalls += r.calls;
    }
    if (action === "quiet") {
      row.quietCalls += r.calls;
      row.quietDecisions++;
    }
  }
  if (!hosts.size) return null;
  for (const r of db
    .prepare(
      `SELECT host,activation_source,count(*) AS n FROM skill_activation
    WHERE at>=? AND at<? AND delivered=1 GROUP BY host,activation_source`,
    )
    .iterate(start, end)) {
    const b = typeof r.host === "string" && hosts.get(r.host)?.breakdown;
    if (!b || typeof r.n !== "number") continue;
    if (r.activation_source === "preload") b.preload.delivered = r.n;
    if (r.activation_source === "native_read") b.reads.native = r.n;
    if (r.activation_source === "vault_load") b.reads.vault = r.n;
  }
  return {
    schema: 1,
    scope: "comb-only",
    windowStart: new Date(start).toISOString(),
    windowEndExclusive: new Date(end).toISOString(),
    observedAt: new Date(end).toISOString(),
    coverage: "partial",
    httpAttempts: attempts,
    providerInputTokens: input,
    cacheHits,
    nativeOtherDecisions: null,
    providerCostUsd: null,
    estimatedCostUsd: null,
    billedUsd: null,
    observations: Array.from(hosts, ([harness, row]) => ({ gateway: "local", harness, ...row })),
  };
}
