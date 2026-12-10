import { isRecord, type HostId, type PreloadRecord, type Skill } from "./types.js";

/** What one tool call returned, with the name of the call that returned it. */
export type CallResult = { call: string; output: string };

export type Parsed = {
  outputs: string[];
  results: CallResult[];
  calls: string[];
  toolCalls: number;
  answer: string;
  model: string | null;
  failed: string | null;
  ended: boolean;
  maxTurns: boolean;
  turns: number;
  tokens: number | null;
  mcpServers: Array<{ name: string; status: string }> | null;
  hookFired: boolean | null;
  hookOutputs: string[];
  failedCalls: Array<{ call: string; message: string }>;
};

const blank = (): Parsed => ({ outputs: [], results: [], calls: [], toolCalls: 0, answer: "", model: null, failed: null, ended: false, maxTurns: false, turns: 0, tokens: null, mcpServers: null, hookFired: null, hookOutputs: [], failedCalls: [] });

const count = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

const usageTokens = (usage: unknown, cacheFields: readonly string[]): number | null => {
  if (!isRecord(usage)) return null;
  const input = count(usage.input_tokens);
  const output = count(usage.output_tokens);
  if (input === null || output === null) return null;
  return input + output + cacheFields.reduce((sum, field) => sum + (count(usage[field]) ?? 0), 0);
};

const claudeCacheFields = ["cache_creation_input_tokens", "cache_read_input_tokens"] as const;
const codexCacheFields: readonly string[] = [];

const lines = (text: string): unknown[] => text.split("\n").flatMap((line) => {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return [];
  try { return [JSON.parse(trimmed)]; } catch { return []; }
});

function blockText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(blockText).filter((text) => text !== "").join("\n");
  if (isRecord(value)) return typeof value.text === "string" ? value.text : "";
  return "";
}

function isStatusPayload(text: string): boolean {
  try {
    const value: unknown = JSON.parse(text.trim());
    return isRecord(value) && "status" in value;
  } catch { return false; }
}

function parseClaude(events: unknown[]): Parsed {
  const parsed = blank();
  parsed.hookFired = false;
  let lastAssistant = "";
  const callNames = new Map<string, string>();
  for (const event of events) {
    if (!isRecord(event)) continue;
    if (event.type === "system" && (event.subtype === "hook_started" || event.subtype === "hook_response")) parsed.hookFired = true;
    if (event.type === "system" && event.subtype === "hook_response") {
      const printed = typeof event.output === "string" ? event.output : typeof event.stdout === "string" ? event.stdout : "";
      if (printed !== "") parsed.hookOutputs.push(printed);
    }
    if (event.type === "system" && typeof event.model === "string") parsed.model = event.model;
    if (event.type === "system" && event.subtype === "init" && Array.isArray(event.mcp_servers)) {
      parsed.mcpServers = event.mcp_servers.filter(isRecord).map((server) => ({ name: String(server.name), status: String(server.status) }));
    }
    const message = isRecord(event.message) ? event.message : null;
    const content = message && Array.isArray(message.content) ? message.content : [];
    if (event.type === "assistant") {
      const text = content.filter(isRecord).filter((block) => block.type === "text").map((block) => blockText(block)).join("");
      if (text !== "") lastAssistant = text;
      parsed.turns += 1;
      for (const block of content.filter(isRecord)) if (block.type === "tool_use") {
        parsed.toolCalls += 1;
        parsed.calls.push(String(block.name));
        if (typeof block.id === "string") callNames.set(block.id, String(block.name));
      }
    }
    if (event.type === "user") {
      if (typeof message?.content === "string") parsed.outputs.push(message.content);
      for (const block of content.filter(isRecord)) {
        if (block.type === "tool_result") {
          const output = blockText(block.content);
          parsed.outputs.push(output);
          parsed.results.push({ call: callNames.get(String(block.tool_use_id)) ?? "", output });
          if (block.is_error === true && !isStatusPayload(output)) parsed.failedCalls.push({ call: callNames.get(String(block.tool_use_id)) ?? "unknown", message: output.slice(0, 200) });
        } else if (block.type === "text") parsed.outputs.push(blockText(block));
      }
    }
    if (event.type === "result") {
      parsed.ended = true;
      parsed.tokens = usageTokens(event.usage, claudeCacheFields);
      if (event.subtype === "error_max_turns") parsed.maxTurns = true;
      if (typeof event.result === "string") parsed.answer = event.result;
      if (event.is_error === true) parsed.failed = typeof event.result === "string" && event.result !== "" ? event.result.slice(0, 300) : "host reported an error";
    }
  }
  if (parsed.answer === "") parsed.answer = lastAssistant;
  return parsed;
}

const codexTools = new Set(["command_execution", "mcp_tool_call", "file_change", "web_search", "collab_tool_call"]);

function parseCodex(events: unknown[]): Parsed {
  const parsed = blank();
  for (const event of events) {
    if (!isRecord(event)) continue;
    if (typeof event.model === "string") parsed.model = event.model;
    if (event.type === "turn.completed") {
      parsed.ended = true;
      const used = usageTokens(event.usage, codexCacheFields);
      if (used !== null) parsed.tokens = (parsed.tokens ?? 0) + used;
    }
    if (event.type === "turn.failed" || event.type === "error") {
      const detail = isRecord(event.error) && typeof event.error.message === "string" ? event.error.message : typeof event.message === "string" ? event.message : "host reported an error";
      parsed.failed = detail.slice(0, 300);
    }
    if (event.type !== "item.completed" || !isRecord(event.item)) continue;
    const item = event.item;
    if (item.type === "agent_message" && typeof item.text === "string") parsed.answer = item.text;
    if (item.type === "agent_message" || item.type === "reasoning" || (typeof item.type === "string" && codexTools.has(item.type))) parsed.turns += 1;
    if (typeof item.type === "string" && codexTools.has(item.type)) {
      parsed.toolCalls += 1;
      const call = item.type === "mcp_tool_call" && typeof item.server === "string" && typeof item.tool === "string" ? `mcp__${item.server}__${item.tool}` : item.type;
      parsed.calls.push(call);
      const returned = (output: string) => { parsed.outputs.push(output); parsed.results.push({ call, output }); };
      if (item.type === "mcp_tool_call" && (item.status === "failed" || (item.error !== undefined && item.error !== null))) {
        const message = isRecord(item.error) && typeof item.error.message === "string" ? item.error.message : typeof item.error === "string" ? item.error : "the call failed";
        const answers = [message, isRecord(item.result) ? blockText(item.result.content) : "", isRecord(item.result) && item.result.structured_content != null ? JSON.stringify(item.result.structured_content) : ""];
        if (!answers.some(isStatusPayload)) parsed.failedCalls.push({ call, message: message.slice(0, 200) });
      }
      if (typeof item.aggregated_output === "string") returned(item.aggregated_output);
      if (isRecord(item.result)) {
        returned(blockText(item.result.content));
        if (item.result.structured_content !== undefined && item.result.structured_content !== null) returned(JSON.stringify(item.result.structured_content));
      }
    }
  }
  return parsed;
}

const preloadHeader = /^Preloaded skill: (.+?) \(p_fit ([0-9.]+), p_pick ([0-9.]+)\)\./m;

const hookContext = (printed: string): string => {
  try {
    const row: unknown = JSON.parse(printed);
    const context = isRecord(row) && isRecord(row.hookSpecificOutput) ? row.hookSpecificOutput.additionalContext : null;
    return typeof context === "string" ? context : printed;
  } catch { return printed; }
};

/** The skill a hook preloaded, read from the header line the gateway puts first in the hook's output; null when no hook output carries one. */
export function preloadFrom(hookOutputs: string[]): PreloadRecord | null {
  for (const printed of hookOutputs) {
    const found = preloadHeader.exec(hookContext(printed));
    if (found?.[1] !== undefined && found[2] !== undefined && found[3] !== undefined) return { skill: found[1], p_fit: Number(found[2]), p_pick: Number(found[3]) };
  }
  return null;
}

export function parseTranscript(host: HostId, text: string): Parsed {
  const events = lines(text);
  return host === "claude" ? parseClaude(events) : parseCodex(events);
}

const collapse = (text: string) => text.replace(/^\s*(?:[^\s:]+:)?\d+[→\t|:]\s?/gm, "").replace(/\s+/g, " ").trim();

function jsonStrings(text: string, depth = 0): string[] {
  const trimmed = text.trim();
  if (depth > 3 || !(trimmed.startsWith("{") || trimmed.startsWith("[") || trimmed.startsWith('"'))) return [];
  try {
    const found: string[] = [];
    const walk = (value: unknown) => {
      if (typeof value === "string") { found.push(value); found.push(...jsonStrings(value, depth + 1)); }
      else if (Array.isArray(value)) value.forEach(walk);
      else if (isRecord(value)) Object.values(value).forEach(walk);
    };
    walk(JSON.parse(trimmed));
    return found;
  } catch { return []; }
}

/**
 * The skills whose SKILL.md body appears whole in something a tool returned, in the order they first appeared. Reading the body through the host's
 * Skill tool, a file read, a shell command or an MCP load all count; naming a skill, or reading only its description, does not.
 */
export function detectLoads(outputs: string[], skills: Skill[]): string[] {
  const loaded: string[] = [];
  const bodies = skills.map((skill) => ({ name: skill.name, body: collapse(skill.body) }));
  outputs.forEach((output, index) => {
    const previous = index > 0 ? [`${outputs[index - 1]}\n${output}`] : [];
    const variants = [output, ...jsonStrings(output), ...previous].map(collapse);
    const hits = bodies
      .map(({ name, body }) => ({ name, at: Math.min(...variants.map((variant) => { const index = variant.indexOf(body); return index < 0 ? Infinity : index; })) }))
      .filter((hit) => Number.isFinite(hit.at))
      .sort((a, b) => a.at - b.at);
    for (const hit of hits) if (!loaded.includes(hit.name)) loaded.push(hit.name);
  });
  return loaded;
}
