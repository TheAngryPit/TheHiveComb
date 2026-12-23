export type Stage = "preload" | "hint" | "native" | "shortcut";
export type DecisionInference = {
  schema: "comb.decisionInference.v1";
  host: "openclaw" | "codex" | "claude" | "other";
  agentSlot: string | null;
  eligible: number | null;
  suppressed: boolean | null;
  stage: Stage;
  provider: "systemone" | "host" | "none";
  attempts: number | null;
  responses: number | null;
  logicalCalls: number | null;
  failed: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  observed: { input: number; inputResponses: number; output: number; outputResponses: number };
  scored: boolean;
  timedOut: boolean;
  cost: null;
  cached: boolean | null;
  fallback: boolean | null;
  ms: number | null;
  outcome: "selected" | "quiet" | "unavailable" | "search" | "skipped";
};
export type DecisionObserver = (event: DecisionInference) => void;
export type CountProvider = (response: boolean, ok: boolean, input?: unknown, output?: unknown) => void;

export function measure(
  observer: DecisionObserver | undefined,
  host: string,
  eligible: number | null,
  stage: Stage,
  agentSlot: string | null = null,
) {
  if (!observer) return;
  const start = Date.now();
  let attempts = 0,
    responses = 0,
    failed = 0,
    tokens = 0,
    inputResponses = 0,
    outputResponses = 0,
    known = true,
    outputs = 0,
    outputKnown = true;
  const count: CountProvider = (response, ok, input, output) => {
    attempts++;
    if (response) responses++;
    if (!ok) failed++;
    if (typeof input === "number" && Number.isSafeInteger(input) && input >= 0 && Number.isSafeInteger(input + tokens)) {
      tokens += input;
      inputResponses++;
    } else known = false;
    if (typeof output === "number" && Number.isSafeInteger(output) && output >= 0 && Number.isSafeInteger(outputs + output)) {
      outputs += output;
      outputResponses++;
    } else outputKnown = false;
  };
  const external = stage === "native";
  const report = (
    outcome: DecisionInference["outcome"],
    cached: boolean | null,
    fallback: boolean | null,
    calls?: number,
    suppressed: boolean | null = null,
    scored = false,
    timedOut = false,
  ) => {
    const data: DecisionInference = {
      schema: "comb.decisionInference.v1",
      host: host === "openclaw" || host === "codex" || host === "claude" ? host : "other",
      stage,
      agentSlot,
      suppressed,
      eligible,
      outcome,
      cached,
      fallback,
      cost: null,
      scored,
      timedOut,
      observed: { input: tokens, inputResponses, output: outputs, outputResponses },
      outputTokens: external || !outputKnown ? null : outputs,
      provider: external ? "host" : attempts ? "systemone" : "none",
      attempts: external ? null : attempts,
      responses: external ? null : responses,
      failed: external ? null : failed,
      logicalCalls:
        external || calls !== undefined
          ? typeof calls === "number" && Number.isSafeInteger(calls) && calls >= 0
            ? calls
            : null
          : attempts,
      inputTokens: external || !known ? null : tokens,
      ms: external ? null : Date.now() - start,
    };
    try {
      Promise.resolve(observer(data)).catch(() => {});
    } catch {}
  };
  return { count, report };
}
