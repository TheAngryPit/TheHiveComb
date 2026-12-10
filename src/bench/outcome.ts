import type { Parsed } from "./transcript.js";
import type { ErrorClass } from "./types.js";

export type Ending = { error: string | null; errorClass: ErrorClass | null };

export type EndingInput = { timedOut: boolean; timeoutSeconds: number; durationMs: number; minTurnMs: number; exit: number | null; stderr: string; parsed: Parsed; expectedMcp: string[] };

/** The shortest a real model turn can take: a hosted-model round trip and the host process start cannot both finish in under a second. SPEC Amendment 2 gives the reasoning. */
export const minPlausibleTurnMs = 1000;

const infrastructureText = /\b(401|403|429|500|502|503|529)\b|unauthori|forbidden|rate.?limit|overloaded|quota|usage limit|credit balance|not logged in|please log ?in|api key|ECONN|ETIMEDOUT|ENOTFOUND|ENOENT|EACCES|network error|spawn|\bMCP\b/i;

const lastLine = (text: string) => text.trim().split("\n").pop() ?? "";

/**
 * Whether a trial's ending says anything about the arm. A timeout, a max-turns stop and a host error after the agent already used a tool are
 * outcomes of what the arm made the agent do and stay in the rates. A host that never started, signed out, was rate limited, lost an MCP
 * server or ended without a result says nothing about the arm and is an infrastructure error.
 */
export function classifyEnding({ timedOut, timeoutSeconds, durationMs, minTurnMs, exit, stderr, parsed, expectedMcp }: EndingInput): Ending {
  const infrastructure = (error: string): Ending => ({ error: error.slice(0, 300), errorClass: "infrastructure" });
  const outcome = (error: string): Ending => ({ error: error.slice(0, 300), errorClass: "outcome" });
  const reported = parsed.mcpServers ?? [];
  const lost = expectedMcp.flatMap((name) => {
    const server = reported.find((entry) => entry.name === name || entry.name.endsWith(`:${name}`));
    return !server ? [`MCP server ${name} was not reported by the host`] : server.status === "connected" ? [] : [`MCP server ${name} ${server.status}`];
  });
  if (parsed.mcpServers !== null && lost.length > 0) return infrastructure(lost.join("; "));
  const brokenSource = parsed.failedCalls.find(({ call }) => expectedMcp.some((name) => call.startsWith(`mcp__${name}__`)));
  if (brokenSource) return infrastructure(`a call to the skill source failed: ${brokenSource.call}: ${brokenSource.message}`);
  if (timedOut && parsed.turns === 0) return infrastructure(`the host made no host turn before the ${timeoutSeconds}s timeout: it hung or never started`);
  if (timedOut) return outcome(`timeout after ${timeoutSeconds}s`);
  const detail = parsed.failed ?? lastLine(stderr);
  if (exit === null) return infrastructure(detail || "the host could not be started");
  if (infrastructureText.test(`${parsed.failed ?? ""}\n${stderr}`)) return infrastructure(detail || `exit ${exit}`);
  if (durationMs < minTurnMs) return infrastructure(`the trial took ${durationMs} ms, below the ${minTurnMs} ms floor no real model turn can beat`);
  if (parsed.maxTurns) return outcome("max turns reached");
  if (exit !== 0 || parsed.failed !== null) {
    const message = detail || `exit ${exit}`;
    return parsed.toolCalls > 0 ? outcome(message) : infrastructure(message);
  }
  if (parsed.turns === 0) return infrastructure("the trial made no host turn: the host produced no model output");
  if (!parsed.ended) return infrastructure("the host ended without a result event");
  return { error: null, errorClass: null };
}
