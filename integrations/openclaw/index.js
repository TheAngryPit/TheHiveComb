import { appendFile, readFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { chooseSkill, hintText, rubricVersion, safeSkillName } from "./hint.js";

const id = "theangry-skills";
// The source OpenClaw's plugin SDK accepts for a skill that is not bundled. A vault skill is told apart by its file path.
const skillSource = "workspace";
const standInVaultRoot = "/theangryskills-vault";
const usageDefaultLimit = 20;
const usageMaxLimit = 100;
const requestTimeoutMs = 30_000;
const libraryMethod = "theangryskills/library";
const hintMethod = "theangryskills/hint";
const hintRecordMethod = "theangryskills/hint_record";
const skillChangedMethod = "theangryskills/skill_changed";
const skillReadMethod = "theangryskills/skill_read";
const viewKey = "theangryskills/view";
const libraryMaxAgeMs = 60_000;
const hintTimeoutMs = 8_000;
const startHint = "Start the local gateway using the macOS install guide (docs/install.md).";

const guidance = [
  "Use native skills first. For named skills use a shortcut or exact vault_load; report misses, never substitute.",
  "Without a native match, vault_search before answering or requesting missing inputs, including diagnosis, reviews, drafts, replies for others and first-step plans. Planning allows read-only lookup, never execution.",
  "Skip casual chat, greetings, simple facts, arithmetic and requests to avoid tools or reads. If deferred, discover vault_search and vault_load together.",
  'For dispatch_action use {"id":"vault_search","args":{"query":"<category nouns in user language + English synonym>"}}.',
  "For a clear match vault_load by handle and follow the body. Use vault_read for files, vault_usage for counts; follow next on failure.",
].join(" ");

const handleOrName = {
  type: "object",
  properties: {
    handle: { type: "string", description: "A skill handle from vault_search." },
    name: { type: "string", description: "A skill's folder or name, when you already know it, instead of a handle." },
  },
  additionalProperties: false,
};

/** One entry per tool: the gateway tool it forwards to, and what the model sees. */
const toolDefinitions = [
  {
    name: "vault_search",
    gatewayTool: "search",
    description: "Find team procedures before work, including replies and plans. Use category nouns in the user's language plus an English synonym. Returns ranked handles.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "A short description of the task." },
        limit: { type: "number", description: "How many candidates to return (default 10, at most 20)." },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "vault_load",
    gatewayTool: "load",
    description: "A vault skill's full instructions (body) and its files, by handle from vault_search (or by name). Follow the body as if the skill were in your skill list.",
    parameters: handleOrName,
    records: true,
  },
  {
    name: "vault_read",
    gatewayTool: "read_resource",
    description: "A file that a loaded vault skill points at, by its resource handle from vault_load.",
    parameters: {
      type: "object",
      properties: { handle: { type: "string", description: "A resource handle from vault_load." } },
      required: ["handle"],
      additionalProperties: false,
    },
  },
  {
    name: "vault_usage",
    run: usageReport,
    description: "Which vault skills are used most: use counts and last use per skill, from OpenClaw's own skill memory (all agents on this OpenClaw). Skills in your own skill list that are not in the vault are not counted here.",
    parameters: {
      type: "object",
      properties: { limit: { type: "number", description: `How many skills to return, most used first (default ${usageDefaultLimit}, at most ${usageMaxLimit}).` } },
      additionalProperties: false,
    },
  },
];

/** A failure the agent can act on, without a stack trace. */
class VaultError extends Error {
  constructor(message) {
    super(message);
    this.name = "VaultError";
    this.stack = message;
  }
}

function readConfig(raw) {
  const config = raw && typeof raw === "object" ? raw : {};
  const missing = ["gatewayUrl", "tokenFile"].filter((key) => typeof config[key] !== "string" || !config[key].trim());
  if (missing.length) {
    throw new VaultError(`The ${id} plugin is not configured: set ${missing.map((key) => `plugins.entries.${id}.config.${key}`).join(", ")}.`);
  }
  let url;
  try { url = new URL(config.gatewayUrl); } catch { throw new VaultError("Invalid gatewayUrl."); }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) {
    throw new VaultError("gatewayUrl must use HTTPS or loopback HTTP.");
  }
  const vaultRoot = typeof config.vaultRoot === "string" && config.vaultRoot.trim() ? config.vaultRoot : standInVaultRoot;
  // The skill hint is on unless turned off: it only runs where the agent has a decision model.
  const hintLog = typeof config.hintLog === "string" && config.hintLog.trim() ? config.hintLog : null;
  // Where the hint's decision comes from: the agent's decision model, else the gateway's (auto); or only one of them.
  const hintSource = ["native", "gateway"].includes(config.hintSource) ? config.hintSource : "auto";
  return { gatewayUrl: config.gatewayUrl, tokenFile: config.tokenFile, vaultRoot, hint: config.hint !== false, hintLog, hintSource, preload: config.preload === true, inlinePreload: config.inlinePreload === true };
}

async function readToken(tokenFile) {
  let text;
  try {
    text = await readFile(tokenFile, "utf8");
  } catch (error) {
    throw new VaultError(`Cannot read the gateway token file ${tokenFile} (${error?.code ?? "unreadable"}). Enroll this harness and write its token there, then retry.`);
  }
  const token = text.trim();
  if (!token) throw new VaultError(`The gateway token file ${tokenFile} is empty. Enroll this harness and write its token there, then retry.`);
  return token;
}

/**
 * What this agent can see, by OpenClaw's own rules: a skill switched off in `skills.entries`, one the agent's `skills` list (else
 * `agents.defaults.skills`) leaves out, or one only a person may start (`disable-model-invocation`) is not offered to it. Sent to the
 * gateway with every call; it can only narrow what the harness's scope allows.
 */
export function viewFor(cfg, agentId) {
  const entries = cfg?.skills?.entries && typeof cfg.skills.entries === "object" ? cfg.skills.entries : {};
  const except = Object.entries(entries).filter(([, entry]) => entry?.enabled === false).map(([key]) => key).sort();
  const id = typeof agentId === "string" ? agentId.trim().toLowerCase() : "";
  const roster = cfg?.agents?.entries ?? cfg?.agents?.list;
  const agent = !id || !roster || typeof roster !== "object" ? undefined
    : Array.isArray(roster) ? roster.find((row) => typeof row?.id === "string" && row.id.trim().toLowerCase() === id)
      : Object.entries(roster).find(([key]) => key.trim().toLowerCase() === id)?.[1];
  const filter = agent && Object.hasOwn(agent, "skills") ? agent.skills : cfg?.agents?.defaults?.skills;
  const only = Array.isArray(filter) ? [...new Set(filter.filter((name) => typeof name === "string").map((name) => name.trim()).filter(Boolean))].sort() : null;
  return { ...(only ? { only } : {}), except, model_invocable: true, ...(/^[a-z0-9_-]{1,64}$/.test(id) ? { agent: id } : {}) };
}

/**
 * The agents whose workspace is `workspaceDir`, by OpenClaw's own resolver: the event names the workspace, not the agent. With no
 * agents configured, OpenClaw runs one, `main`.
 */
function agentsFor(api, cfg, workspaceDir) {
  const roster = cfg?.agents?.entries ?? cfg?.agents?.list;
  const listed = !roster || typeof roster !== "object" ? []
    : Array.isArray(roster) ? roster.map((row) => row?.id).filter((agentId) => typeof agentId === "string") : Object.keys(roster);
  const ids = listed.length ? listed : ["main"];
  const resolve = api.runtime?.agent?.resolveAgentWorkspaceDir;
  if (typeof resolve !== "function") return [];
  const target = path.resolve(workspaceDir);
  return ids.filter((agentId) => {
    try { return path.resolve(resolve(cfg, agentId)) === target; } catch { return false; }
  }).sort();
}

/**
 * Tells the gateway what OpenClaw changed in an agent's own skills (a ClawHub install or update, a Workshop skill, a removal), so
 * the manager sees it. Only installs that go through the Gateway raise this; a CLI install is found by reading the workspaces
 * instead. A change outside every agent's workspace (the staging copy a library import makes) is not an agent's, and is not sent.
 */
async function reportSkillChange(api, event, ctx) {
  const artifact = event?.after ?? event?.before;
  const workspaceDir = ctx?.workspaceDir;
  if (!artifact?.name || typeof workspaceDir !== "string") return;
  try {
    const agents = agentsFor(api, currentConfig(api), workspaceDir);
    if (!agents.length) return;
    const config = readConfig(api.pluginConfig);
    await rpcCall(config, skillChangedMethod, {
      action: event.action, source: event.source, name: artifact.skillKey ?? artifact.name,
      workspace: path.basename(workspaceDir), agents,
      version: artifact.revision?.sourceVersion ?? artifact.revision?.declaredVersion ?? null,
      content_sha256: artifact.revision?.contentSha256 ?? null,
    }, AbortSignal.timeout(5_000));
  } catch {
    // observing must never fail an install
  }
}

function hostIds(ctx, toolCallId) {
  return {
    ...(typeof ctx?.runId === "string" && ctx.runId ? { run: ctx.runId } : {}),
    ...(typeof ctx?.sessionId === "string" && ctx.sessionId ? { session_id: ctx.sessionId } : {}),
    ...(typeof (ctx?.delegateId ?? ctx?.delegate_id) === "string" && (ctx.delegateId ?? ctx.delegate_id) ? { delegate_id: ctx.delegateId ?? ctx.delegate_id } : {}),
    ...(typeof toolCallId === "string" && toolCallId ? { tool_call_id: toolCallId } : {}),
  };
}

function reportSkillRead(api, event, ctx) {
  const name = event?.params?.name;
  const companion = event?.params?.relativePath ?? event?.params?.relative_path;
  if (event?.toolName !== "skills_read" || event.error || event.result?.isError === true || event.result?.details?.error || typeof name !== "string" || companion !== undefined) return;
  try {
    const config = readConfig(api.pluginConfig);
    rpcCall(config, skillReadMethod, { name, ...hostIds(ctx, event?.toolCallId) }, AbortSignal.timeout(2_000), viewFor(resolvedConfig(api, ctx), ctx?.agentId)).catch(() => {});
  } catch {}
}

async function reportRunFinished(api, _event, ctx) {
  const correlation = hostIds(ctx);
  if (!correlation.run) return;
  const session = sessions.get(sessionKey(ctx));
  const receipt = session?.runHints.get(ctx.runId)?.inlineReceipt;
  if (receipt) {
    correlation.inline_receipt = receipt;
    correlation.context_id = session.context;
  }
  const past = session?.runHints.get(ctx.runId)?.projection;
  if (past && _event?.success === true) {
    session.pastBlocks ??= new Map();
    session.pastBlocks.set(past.digest, past);
    if (session.pastBlocks.size > 64) session.pastBlocks.delete(session.pastBlocks.keys().next().value);
  }
  session?.runHints.delete(ctx.runId);
  try {
    const config = readConfig(api.pluginConfig);
    const view = viewFor(currentConfig(api, ctx), ctx?.agentId);
    await rpcCall(config, "theangryskills/run_finished", correlation, AbortSignal.timeout(2_000), view);
  } catch {}
}

/** The config OpenClaw runs with now: a tool call's own, else the process's current one, else the one the plugin was loaded with. */
function resolvedConfig(api, ctx) {
  return ctx?.getRuntimeConfig?.() ?? ctx?.runtimeConfig ?? ctx?.config ?? api.runtime?.config?.current?.() ?? api.config;
}

function currentConfig(api, ctx) {
  try { return resolvedConfig(api, ctx); } catch { return ctx ? { agents: { defaults: { skills: [] } } } : api.config; }
}

let requestId = 0;

/** One JSON-RPC `tools/call` to the gateway; returns its structuredContent. */
async function callGateway(config, tool, args, view, ctx, toolCallId, signal, preload = false) {
  const body = await rpcCall(config, "tools/call", { name: tool, arguments: args }, signal, view, { ...hostIds(ctx, toolCallId), ...(tool === "load" ? { context_id: sessionOf(ctx)?.context } : {}), ...(preload ? { preload: true } : {}) });
  const result = body?.result?.structuredContent;
  if (!result || typeof result !== "object") throw new VaultError(`The gateway at ${config.gatewayUrl} returned no result for ${tool}.`);
  return result;
}

/** One JSON-RPC request to the gateway, authenticated with the harness token; returns the parsed body. */
async function rpcCall(config, method, params, signal = AbortSignal.timeout(requestTimeoutMs), view, meta = {}) {
  const token = await readToken(config.tokenFile);
  let response;
  try {
    response = await fetch(config.gatewayUrl, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++requestId, method, params: view || Object.keys(meta).length ? { ...params, _meta: { ...meta, ...(view ? { [viewKey]: view } : {}) } } : params }),
      signal,
    });
  } catch (error) {
    const timedOut = error?.name === "TimeoutError";
    throw new VaultError(timedOut
      ? `The TheHiveComb gateway at ${config.gatewayUrl} did not answer within ${requestTimeoutMs / 1000}s. ${startHint}`
      : `Cannot reach the TheHiveComb gateway at ${config.gatewayUrl}. ${startHint}`);
  }
  if (response.status === 401 || response.status === 403) {
    throw new VaultError(`The gateway refused the token in ${config.tokenFile} (HTTP ${response.status}). Re-enroll this harness and write the new token there.`);
  }
  let body;
  try {
    body = await response.json();
  } catch {
    throw new VaultError(`The gateway at ${config.gatewayUrl} answered HTTP ${response.status} with something that is not JSON-RPC. Check gatewayUrl points at its /mcp endpoint.`);
  }
  if (body?.error) {
    const error = new VaultError(`The gateway rejected the call: ${body.error.message ?? "unknown error"}.`);
    error.rpcCode = body.error.code;
    throw error;
  }
  return body;
}

/** The library the hint chooses from: every skill this agent may see, cached for a minute per view (the gateway applies both). */
const libraries = new Map();
async function librarySnapshot(config, signal, view, fresh = false, namesOnly = false) {
  const key = `${config.gatewayUrl}\0${config.tokenFile}\0${JSON.stringify(view ?? null)}\0${namesOnly ? "names" : "full"}`;
  const held = libraries.get(key);
  if (!fresh && held && Date.now() - held.at < libraryMaxAgeMs) return held;
  let result;
  try {
    result = (await rpcCall(config, libraryMethod, namesOnly ? { projection: "names" } : {}, signal, view))?.result;
  } catch (error) {
    if (!namesOnly || signal?.aborted || !(error instanceof VaultError) || error.rpcCode !== -32602) throw error;
    result = (await rpcCall(config, libraryMethod, {}, signal, view))?.result;
  }
  if (result?.status !== "ok") throw new VaultError("The gateway returned no skill library.");
  let entries;
  if (namesOnly && result.projection === "names" && result.openclaw_selection_only === true && Array.isArray(result.names) && result.names.every((name) => typeof name === "string")) {
    entries = result.names.map((name) => ({ name, description: "" }));
  } else if (Array.isArray(result.skills)) entries = result.skills;
  else throw new VaultError("The gateway returned no skill library.");
  const skills = entries.filter((s) => typeof s?.name === "string" && typeof s?.description === "string" && (!view?.only || view.only.includes(s.name)) && !view?.except?.includes(s.name));
  const snapshot = { at: Date.now(), skills, selectionOnly: result.openclaw_selection_only === true };
  libraries.delete(key);
  libraries.set(key, snapshot);
  while (libraries.size > 32) libraries.delete(libraries.keys().next().value);
  return snapshot;
}

async function readLibrary(config, signal, view) {
  return (await librarySnapshot(config, signal, view)).skills;
}

/**
 * What each conversation was hinted and loaded, by OpenClaw's session id (new on /new and /reset). Kept in this process only: a
 * Gateway restart forgets it, which at worst repeats one hint. Bounded, oldest conversation dropped first.
 */
const sessionMemoryTtlMs = 6 * 60 * 60 * 1000;
const maxSessions = 500;
const sessions = new Map();

const talkConsultTool = "openclaw_agent_consult";

function triggerOf(ctx) {
  const named = typeof ctx?.trigger === "string" && /^[a-z]{1,16}$/.test(ctx.trigger) ? ctx.trigger : undefined;
  if (named && named !== "user") return named;
  if (ctx?.inputProvenance?.kind === "inter_session") return "agent";
  if (ctx?.inputProvenance?.kind === "internal_system" && ctx.inputProvenance.sourceTool !== talkConsultTool) return "system";
  if (typeof ctx?.jobId === "string" && ctx.jobId) return "cron";
  return named;
}

const openClawTimestamp = /^\[(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{4}-\d{2}-\d{2} \d{2}:\d{2} GMT[+-]\d{1,2}(?::\d{2})?\]\s+/i;
const startedByPerson = (trigger) => trigger === undefined || trigger === "user" || trigger === "manual";

function sessionKey(ctx) {
  const id = ctx?.sessionId ?? ctx?.sessionKey;
  return typeof id === "string" && id ? JSON.stringify([ctx.agentId, ctx.sessionId, ctx.sessionKey, ctx.delegateId ?? ctx.delegate_id]) : null;
}

function sessionOf(ctx) {
  const key = sessionKey(ctx);
  if (!key) return null;
  const now = Date.now();
  let session = sessions.get(key);
  if (session && now - session.at > sessionMemoryTtlMs) session = undefined;
  sessions.delete(key);
  session ??= { context: randomUUID(), id: ctx.sessionId, key: ctx.sessionKey, hinted: new Set(), loaded: new Set(), runHints: new Map(), inFlight: new Set(), at: now };
  session.at = now;
  sessions.set(key, session);
  if (sessions.size > maxSessions) sessions.delete(sessions.keys().next().value);
  return session;
}

const seenOf = (session) => (session ? { hinted: [...session.hinted], loaded: [...session.loaded] } : null);

/** A message's text: a string, or the text blocks of a content array. */
function textOf(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n");
  return "";
}

/**
 * Before the agent's turn: asks which vault skill fits the operator's message (the agent's decision model, else the gateway's own
 * hint), and adds a line pointing at it. Quiet when nothing fits and whenever anything fails: a hint is help, never a gate.
 */
async function skillHint(api, event, ctx) {
  let config;
  try { config = readConfig(api.pluginConfig); } catch { return undefined; }
  const record = (outcome) => recordHint(config, outcome);
  const trigger = triggerOf(ctx);
  const hasCurrentUserMessage = event != null && Object.hasOwn(event, "currentUserMessage");
  const current = event?.currentUserMessage;
  const legacyShortcutPrompt = !hasCurrentUserMessage
    && (trigger === "user" || trigger === "manual")
    && Array.isArray(event?.messages)
    && event.messages.length === 0
    && typeof event?.prompt === "string"
    && !/[\r\n]/.test(event.prompt)
    ? event.prompt
    : undefined;
  const shortcutRequest = hasCurrentUserMessage ? current : legacyShortcutPrompt?.replace(openClawTimestamp, "");
  const toolRequest = hasCurrentUserMessage ? current : event?.prompt;
  if (typeof toolRequest === "string" && startedByPerson(trigger)) {
    const request = toolRequest.trim().replace(openClawTimestamp, "");
    const command = request.replace(/^(\/[\w.-]+)@\w+(?=[\s:]|$)/, "$1");
    if (command.startsWith("/") && !/^\/skill\s/i.test(command)) {
      try {
        if (api.runtime?.channel?.commands?.isControlCommandMessage?.(command, currentConfig(api, ctx)) === true) return undefined;
      } catch {
        return undefined;
      }
    }
    const direct = /^(?:(?:please|por favor)\s+)?(?:use|call|invoke|run|usa|utiliza|utilize|chama|chame|executa|execute)\s+(?:(?:the|a|o)\s+)?[`'"]?(?:mcp__openclaw__)?vault_load[`'"]?\s+(to\s+load|for|with|para\s+carregar|para|com)\s+[`'"]?([a-z0-9][a-z0-9._-]*)[`'"]?(.*)$/i.exec(request);
    if (direct && !/^(?:a|an|the|um|uma|o)$/i.test(direct[2])
      && (/^(?:to\s+load|para\s+carregar)$/i.test(direct[1]) || /^[.!?\s]*$/.test(direct[3]))) return undefined;
  }
  if (typeof shortcutRequest === "string" && startedByPerson(trigger)) {
    const shortcut = /^(?:\/skill\s+|[$/])([a-z0-9][a-z0-9._-]*)(?:\s|$)/i.exec(shortcutRequest.trim())?.[1];
    if (shortcut) {
      const baseView = viewFor(currentConfig(api, ctx), ctx?.agentId);
      const view = { ...baseView };
      const session = sessionOf(ctx);
      if (!legacyShortcutPrompt && (trigger === "user" || trigger === "manual")) view.model_invocable = false;
      view.user_invocable = true;
      try {
        const skill = await callGateway(config, "load", { name: shortcut }, view, ctx, undefined, AbortSignal.timeout(hintTimeoutMs));
        if ((session && sessions.get(sessionKey(ctx)) !== session) || JSON.stringify(baseView) !== JSON.stringify(viewFor(currentConfig(api, ctx), ctx?.agentId))) return undefined;
        if (skill.status !== "ok" || typeof skill.body !== "string") return undefined;
        if (typeof event.prompt === "string" && event.prompt.includes(skill.body)) return undefined;
        session?.loaded.add(skill.name);
        const resources = skill.resources?.length ? "\nFiles for vault_read: " + JSON.stringify(skill.resources) : "";
        return { prependContext: `The user selected ${shortcut}. Follow this SKILL.md directly.\n\n${skill.body}${resources}` };
      } catch {
        return undefined;
      }
    }
  }
  if (!config.hint) { await record({ outcome: "off" }); return undefined; }
  const native = config.hintSource !== "gateway" && typeof api.runtime?.decisions?.evaluate === "function";
  const viaGateway = config.hintSource !== "native";
  if (!native && !viaGateway) { await record({ outcome: "no_decision_runtime" }); return undefined; }
  const messages = Array.isArray(event?.messages) ? event.messages : [];
  // The explicit current request when the harness gives one (an empty string means none). Without it (a legacy path), the current
  // request is the event's prompt: never the history, whose last user message is the PREVIOUS request.
  const explicit = typeof event?.currentUserMessage === "string";
  const message = explicit ? event.currentUserMessage : typeof event?.prompt === "string" ? event.prompt : "";
  if (!message.trim()) { await record({ outcome: "no_request" }); return undefined; }
  // The agent's last reply before this request: the history holds prior turns only, or ends with this request when it is included.
  const last = messages.at(-1);
  const prior = last?.role === "user" && textOf(last.content).trim() === message.trim() ? messages.slice(0, -1) : messages;
  const previous = textOf([...prior].reverse().find((m) => m?.role === "assistant")?.content);
  const source = `${explicit ? "currentUserMessage" : "prompt"}, ${message.length} chars`;
  const signal = AbortSignal.timeout(hintTimeoutMs);
  const view = viewFor(currentConfig(api, ctx), ctx?.agentId);
  const session = sessionOf(ctx);
  const contextIsCurrent = () => !signal.aborted && (!session || sessions.get(sessionKey(ctx)) === session)
    && JSON.stringify(viewFor(currentConfig(api, ctx), ctx?.agentId)) === JSON.stringify(view);
  const seen = seenOf(session);
  const origin = triggerOf(ctx) ? { trigger: triggerOf(ctx) } : {};
  const failures = [];
  const started = Date.now();
  // A skipped turn is reported to the gateway too, so an outage of the judges shows in the decision store. Fire and forget.
  if (!startedByPerson(origin.trigger)) {
    rpcCall(config, hintRecordMethod, { action: "quiet", why: "not_a_person", rubric_version: rubricVersion, model: null, calls: 0, ms: Date.now() - started, ...origin, ...hostIds(ctx) }, AbortSignal.timeout(2_000), view).catch(() => {});
    return undefined;
  }
  const runId = typeof ctx?.runId === "string" && ctx.runId ? ctx.runId : null;
  const fingerprint = runId && session
    ? createHash("sha256").update(JSON.stringify([config.gatewayUrl, config.tokenFile, config.hintSource, ctx.agentId, view, message, previous, explicit, origin.trigger])).digest("hex")
    : null;
  const priorHint = runId && session?.runHints.get(runId);
  const rebuild = priorHint && priorHint.fingerprint === fingerprint && !session.loaded.has(priorHint.skill) ? priorHint : null;
  if (rebuild) seen.hinted = seen.hinted.filter((name) => name !== rebuild.skill);
  const reportSkip = (reasons) => { rpcCall(config, hintRecordMethod, { action: "skipped", why: skipReason(reasons), rubric_version: rubricVersion, model: null, calls: 0, ms: Date.now() - started, ...origin, ...hostIds(ctx) }, AbortSignal.timeout(2_000), view).catch(() => {}); };
  const flight = config.preload && session ? fingerprint : null;
  if (flight && session.inFlight.has(flight)) return undefined;
  if (flight) session.inFlight.add(flight);
  try {
    let decision = null;
    let text = null;
    let via = null;
    let chosenHandle;
    let preserveSteps = false;
    let inlineReceipt;
    const replay = priorHint?.preload && priorHint.fingerprint === fingerprint;
    const preload = config.preload && viaGateway;
    const inline = preload && config.inlinePreload && !replay && session && runId && !!ctx.sessionId;
    let selection = preload && !inline ? await librarySnapshot(config, signal, view, true, true) : null;
    if (selection && !contextIsCurrent()) return undefined;
    if (inline || selection?.selectionOnly) {
      try {
        const preloaded = replay
          ? { status: "ok", action: "hint", why: "preload", skill: priorHint.skill, handle: priorHint.handle, selection_only: true, preserve_steps: priorHint.preserveSteps }
          : (await rpcCall(config, hintMethod, { message: message.slice(0, 4_000), preload: "only", selection_only: true, ...(inline ? { inline_preload: "comb-v1" } : {}), context_id: session?.context, ...hostIds(ctx), ...(seen ? { seen } : {}), ...origin }, signal, view))?.result;
        if (!contextIsCurrent()) return undefined;
        const bundled = inline && preloaded?.inline_preload === "comb-v1";
        if (bundled) {
          const item = preloaded.inline;
          if (preloaded.status !== "ok" || preloaded.action !== "hint" || preloaded.why !== "preload" || preloaded.selection_only !== true ||
              !safeSkillName(preloaded.skill) || !validHandle(preloaded.handle) || item?.name !== preloaded.skill ||
              item.handle !== preloaded.handle || item.status !== "ok" || typeof item.body !== "string" || !item.body || item.body.length > 8000 ||
              !Number.isSafeInteger(item.resources_total) || item.resources_total < 0 ||
              typeof item.receipt !== "string" || !/^[a-f0-9]{32}$/.test(item.receipt) ||
              (view.only && !view.only.includes(item.name)) || view.except.includes(item.name)) return undefined;
          inlineReceipt = item.receipt;
        } else if (inline && preloaded?.action === "hint") {
          // Validate legacy membership without repeating selection.
          if (preloaded.inline_preload !== undefined || preloaded.inline !== undefined || preloaded.selection_only !== true) return undefined;
          selection = await librarySnapshot(config, signal, view, true, true);
          if (!contextIsCurrent() || !selection.selectionOnly) return undefined;
        }
        if (preloaded?.status === "ok" && preloaded.action === "quiet" && ["already_preloaded", "arithmetic_only", "no_fit"].includes(preloaded.why)) return undefined;
        if (preloaded?.status === "ok" && preloaded.selection_only === true && preloaded.action === "hint" && preloaded.why === "preload_reference") {
          if (!validName(preloaded.skill, selection.skills) || !validHandle(preloaded.handle)) return undefined;
          return reference(preloaded.handle);
        }
        if (preloaded?.status === "ok" && preloaded.selection_only === true && preloaded.action === "hint" && preloaded.why === "preload") {
          if (bundled || validName(preloaded.skill, selection.skills)) {
            if (preloaded.handle !== undefined && !validHandle(preloaded.handle)) return undefined;
            chosenHandle = preloaded.handle;
            preserveSteps = preloaded.preserve_steps === true;
            const currentView = viewFor(currentConfig(api, ctx), ctx?.agentId);
            if (JSON.stringify(currentView) !== JSON.stringify(view)) return undefined;
            const target = chosenHandle ? { handle: chosenHandle } : { name: preloaded.skill };
            const loaded = bundled ? preloaded.inline : await callGateway(config, "load", target, currentView, ctx, undefined, signal, true);
            if (!contextIsCurrent()) return undefined;
            if (chosenHandle && (loaded.status !== "ok" || loaded.handle !== chosenHandle)) return undefined;
            if (loaded.status === "ok" && loaded.name === preloaded.skill && typeof loaded.body === "string" && loaded.body) {
              decision = { action: "hint", skill: preloaded.skill, why: "preload" };
              if (loaded.body.length > 8_000) return validHandle(loaded.handle) ? reference(loaded.handle) : undefined;
              const hasResources = loaded.resources_total > 0 || (Array.isArray(loaded.resources) && loaded.resources.length > 0);
              const resourceHandle = validHandle(loaded.handle) ? loaded.handle : chosenHandle;
              if (hasResources && !validHandle(resourceHandle)) return undefined;
              const guidance = hasResources ? `For companion file handles call vault_load with ${JSON.stringify({ handle: resourceHandle })}.` : "No search or load is needed.";
              text = `Preloaded skill: ${preloaded.skill}. Follow this SKILL.md. ${guidance}\n\n${loaded.body}`;

              via = "gateway_preload";
            }
          }
        }
      } catch (error) {
        if (inline) return undefined;
        failures.push(`preload: ${error?.name === "TimeoutError" ? "timed_out" : "unavailable"}`);
      }
    }
    if (!decision && native) {
      // The agent's own decision model first: the harness's choice of model, billing and policy.
      const skills = await readLibrary(config, signal, view);
      if (rebuild?.singleNative && skills.some((skill) => skill.name === rebuild.skill)) {
        return { prependContext: hintText({ action: "hint", skill: rebuild.skill }) };
      }
      const evaluate = (input) => api.runtime.decisions.evaluate(input, { agentId: ctx?.agentId, purpose: "theangryskills.skill-hint", rubricVersion, timeoutMs: hintTimeoutMs, signal });
      const chosen = await chooseSkill({ message: message.slice(0, 4_000), previous, skills, evaluate, seen });
      if (chosen.error) failures.push(`decision model: ${chosen.error}`);
      else {
        decision = chosen.decision; text = hintText(decision); via = "native";
        rpcCall(config, hintRecordMethod, { ...decision, rubric_version: rubricVersion, model: chosen.model ?? null, calls: chosen.calls, ms: Date.now() - started, ...(chosen.signals ? { signals: chosen.signals } : {}), ...origin, ...hostIds(ctx) }, AbortSignal.timeout(2_000), view).catch(() => {});
      }
    }
    if (!decision && viaGateway) {
      // The gateway's own hint (theangry-skills v2 gateway hint): the same rubric, asked by the gateway with the operator's key.
      const answer = (await rpcCall(config, hintMethod, { message: message.slice(0, 4_000), ...(previous ? { previous } : {}), ...(seen ? { seen } : {}), ...hostIds(ctx), context_id: session?.context, preload: "skip", ...origin }, signal, view))?.result;
      if (answer?.status === "ok") {
        const skills = answer.action === "quiet" ? [] : (selection ?? await librarySnapshot(config, signal, view, true)).skills;
        decision = validatedDecision(answer, skills);
        if (decision) { text = hintText(decision); via = "gateway"; preserveSteps = answer.preserve_steps === true; }
        else failures.push("gateway: invalid_decision");
      } else {
        failures.push(`gateway: ${answer?.reason ?? "no_answer"}${answer?.detail ? ` (${answer.detail})` : ""}`);
      }
    }
    if (!decision) {
      api.logger?.info?.(`${id}: skill hint skipped (${failures.join("; ")}; ${source})`);
      await record({ outcome: "skipped", error: failures.join("; "), source });
      reportSkip(failures);
      return undefined;
    }
    if (session && decision.action === "hint") {
      if (via !== "gateway_preload") session.hinted.add(decision.skill);
      if (fingerprint && text && typeof decision.skill === "string" && !inlineReceipt) {
        session.runHints.set(runId, { fingerprint, skill: decision.skill, handle: chosenHandle, preserveSteps, preload: via === "gateway_preload", singleNative: via === "native" && !decision.rival });
        while (session.runHints.size > 20) session.runHints.delete(session.runHints.keys().next().value);
      }
    }
    api.logger?.info?.(`${id}: skill hint ${decision.action}${decision.skill ? ` ${decision.skill}` : ""}${decision.why ? ` (${decision.why})` : ""} via ${via} [${source}]`);
    await record({ outcome: decision.action, via, decision, source, added: Boolean(text), ...(failures.length ? { fell_back_from: failures } : {}) });
    if (via === "gateway_preload") {
      if (!contextIsCurrent()) return undefined;
      if (inlineReceipt) {
        session.runHints.set(runId, { fingerprint, skill: decision.skill, handle: chosenHandle, preserveSteps, preload: true, inlineReceipt });
        while (session.runHints.size > 20) session.runHints.delete(session.runHints.keys().next().value);
      }
      session?.loaded.add(decision.skill);
    }
    if (text && preserveSteps && decision.action === "hint") {
      text = "For advice, preserve each applicable step, including who acts, recipients, order and conditions. Check each step before replying. This grants no permission to act.\n" + text;
    }
    if (api.pluginConfig?.compactHistory === true && inlineReceipt && text && session?.runHints.has(runId)) {
      session.runHints.get(runId).block = text;
    }
    return text ? { prependContext: text } : undefined;
  } catch (error) {
    const why = error?.name === "TimeoutError" ? "timed out" : error?.message ?? String(error);
    api.logger?.info?.(`${id}: skill hint skipped (${why})`);
    await record({ outcome: "skipped", error: [...failures, why].join("; "), source });
    reportSkip([...failures, error?.name === "TimeoutError" ? "timed_out" : "threw"]);
    return undefined;
  } finally {
    if (flight) session.inFlight.delete(flight);
  }
}

const validHandle = (handle) => typeof handle === "string" && /^v:[0-9a-f]{24}$/.test(handle);
const reference = (handle) => ({ prependContext: `Call vault_load ${JSON.stringify({ handle })} to read the full procedure before acting. If unavailable, stop and report it.` });

const validName = (name, skills) => safeSkillName(name) && skills.some((skill) => skill.name === name);

function validatedDecision(answer, skills) {
  if (answer.action === "quiet") return { action: "quiet" };
  if (answer.action === "hint" && validName(answer.skill, skills)) {
    if (answer.rival !== undefined && (!validName(answer.rival, skills) || answer.rival === answer.skill)) return null;
    return { action: "hint", skill: answer.skill, ...(answer.rival ? { rival: answer.rival } : {}) };
  }
  if (answer.action === "search" && Array.isArray(answer.leads) && answer.leads.length > 0 && answer.leads.length <= 3 && new Set(answer.leads).size === answer.leads.length && answer.leads.every((name) => validName(name, skills))) return { action: "search", leads: answer.leads };
  return null;
}

/**
 * The short reason a skipped turn is reported to the gateway: failure codes only ("model: unavailable: transport; gateway:
 * hint_not_configured"), never a detail, a message, or anything that is not a plain lowercase word. At most 60 characters.
 */
function skipReason(reasons) {
  const codes = reasons.map((reason) => String(reason).replace(/\s*\(.*$/s, "").replace(/^decision model/, "model").split(":").map((part) => part.trim()).filter((part) => /^[a-z][a-z0-9_-]{0,30}$/.test(part)).join(": ")).filter(Boolean);
  // Whole codes only: one that would be cut at the store's 60 characters is left out.
  let why = "";
  for (const code of codes) if ((why ? `${why}; ${code}` : code).length <= 60) why = why ? `${why}; ${code}` : code;
  return why || "unknown";
}

/**
 * With `hintLog` set, one JSON line per turn saying what the hint did: off, no decision runtime, no request, skipped (with why), or
 * the decision. Never the request's text. A host that drops plugin log lines (a headless `agent exec`) still leaves this. Best effort.
 */
async function recordHint(config, outcome) {
  if (!config.hintLog) return;
  try { await appendFile(config.hintLog, `${JSON.stringify({ at: new Date().toISOString(), ...outcome })}\n`); } catch { /* a log is never a gate */ }
}

const isFolder = (folder) => typeof folder === "string" && !["", ".", ".."].includes(folder) && path.basename(folder) === folder;
const skillUsageKey = (config, folder) => path.join(config.vaultRoot, folder, "SKILL.md");

/** OpenClaw's own skill memory sees this load as a use of the vault skill. A recording failure never fails the load. */
function recordLoad(api, config, answer) {
  try {
    if (answer.status !== "ok" || !isFolder(answer.folder)) return;
    api.runtime.skills.recordUsed({
      skillFile: skillUsageKey(config, answer.folder),
      skillName: answer.name,
      skillSource,
    });
  } catch (error) {
    api.logger?.warn?.(`${id}: could not record the load in OpenClaw's skill memory: ${error?.message ?? error}`);
  }
}

async function usageReport(api, config, params, view) {
  if (typeof api.runtime?.skills?.readUsage !== "function") {
    return { status: "unavailable", reason: "no_skill_memory", next: "This OpenClaw cannot read its skill memory from a plugin: update OpenClaw." };
  }
  const skills = (await readLibrary(config, AbortSignal.timeout(requestTimeoutMs), view)).filter((skill) => isFolder(skill.folder));
  const files = skills.map((skill) => skillUsageKey(config, skill.folder));
  const { tracked, usage } = await api.runtime.skills.readUsage({ skillFiles: files });
  const used = skills.flatMap((skill, index) => {
    const row = usage.get(files[index]);
    return row ? [{ name: skill.name, uses: row.useCount, last_used_at: new Date(row.lastUsedAtMs).toISOString() }] : [];
  }).sort((a, b) => b.uses - a.uses || b.last_used_at.localeCompare(a.last_used_at) || a.name.localeCompare(b.name));
  const limit = Number.isInteger(params.limit) && params.limit > 0 ? Math.min(params.limit, usageMaxLimit) : usageDefaultLimit;
  return {
    status: "ok", source: "openclaw_skill_memory", tracked, vault_skills: skills.length, used_skills: used.length, skills: used.slice(0, limit),
    ...(tracked ? {} : { note: "This OpenClaw process does not save skill use (only the Gateway does), so these counts leave out its own loads." }),
  };
}

function guideSearch(answer, query, view) {
  const { candidates, total_skills: total } = answer;
  if (answer.scan_complete === false) {
    if (Array.isArray(candidates) && candidates.length) answer.next ??= "The scan is incomplete. Do not reformulate or infer absence from these results. A clear match can still be loaded.";
    return;
  }
  if (view.only && total === 0) {
    answer.next ??= "No skills are visible. The agent skill allowlist and gateway scope both apply. Check both with the operator.";
    return;
  }
  if (!Number.isInteger(total) || total < 1 || !Array.isArray(candidates)) return;
  if (!candidates.length) {
    if (answer.remaining === 0) answer.next ??= "No text match. For an unnamed task on the first search, retry once with separate category nouns (split compounds) and a short English synonym. Otherwise stop.";
    return;
  }
  const text = typeof query === "string" ? query.trim().toLowerCase() : "";
  if (candidates.length >= total || !/\S\s+\S/u.test(text)) return;
  if (candidates.some(c => typeof c?.description !== "string" || typeof c.name !== "string" || c.name.toLowerCase() === text || c.description.toLowerCase().includes(text))) return;
  answer.next ??= "Load only if the description fits the whole task. If none fit an unnamed task on the first search, retry once with separate category nouns (split compounds) and an English synonym. Otherwise stop.";
}

const digest = text => createHash("sha256").update(text).digest("hex");
function inputText(m) {
  const c = m?.content;
  return m?.role === "user" && Array.isArray(c) && c.length === 1 && c[0]?.type === "input_text" && typeof c[0].text === "string" ? c[0].text : "";
}

export function trimPastPreloads(event, session, runId) {
  const hint = session?.runHints.get(runId);
  const input = event.payload?.input;
  if (!hint?.block || event.runtime !== "embedded" || event.requestKind !== "turn" || !Array.isArray(input)) return;
  const current = input.findLastIndex(m => m?.role === "user");
  const text = inputText(input[current]);
  const start = text.indexOf(hint.block);
  if (start < 0 || start !== text.lastIndexOf(hint.block) || !text.slice(start + hint.block.length).trim()) return;
  hint.projection = { digest: digest(text), start, length: hint.block.length, skill: hint.skill };
  if (!session.pastBlocks?.size) return;
  let changed = false;
  const unique = new Set(), repeated = new Set();
  for (const msg of input) {
    const value = inputText(msg);
    if (unique.has(value)) repeated.add(value);
    unique.add(value);
  }
  const projected = input.map((m,i) => {
    if (i >= current) return m;
    const prior = inputText(m);
    const old = prior && session.pastBlocks.get(digest(prior));
    if (repeated.has(prior) || !old || old.skill === hint.skill) return m;
    changed = true;
    const reduced = prior.slice(0,old.start) + prior.slice(old.start + old.length);
    return {...m, content:[{...m.content[0], text: reduced}]};
  });
  if (changed) return {payload: {...event.payload, input: projected}};
}

export default {
  id,
  name: "TheHiveComb",
  description: "Search and load skills from the operator's vault through the local gateway.",
  register(api) {
    api.registerTool(
      (ctx) => toolDefinitions.map((definition) => ({
        name: definition.name,
        label: definition.name,
        description: definition.description,
        parameters: definition.parameters,
        // recordUsed attributes the use to the executing tool call, so it must run inside execute.
        async execute(_callId, params) {
          const config = readConfig(api.pluginConfig);
          const view = viewFor(currentConfig(api, ctx), ctx?.agentId);
          const read = definition.gatewayTool === "load" || definition.gatewayTool === "read_resource";
          const session = read ? sessionOf(ctx) : null;
          const answer = definition.run ? await definition.run(api, config, params ?? {}, view) : await callGateway(config, definition.gatewayTool, params ?? {}, view, ctx, _callId);
          if (definition.gatewayTool === "search" && answer.status === "ok") guideSearch(answer, params?.query, view);
          if (read && ((session && sessions.get(sessionKey(ctx)) !== session) || JSON.stringify(view) !== JSON.stringify(viewFor(currentConfig(api, ctx), ctx?.agentId)))) throw new VaultError("The session context or permissions changed during the read. Retry in the current session.");
          if (definition.gatewayTool === "load" && answer.status === "ok" && answer.scan_complete !== false && typeof answer.body === "string" && answer.body.trim()) {
            answer.application_guidance ??= "Follow the explicit user request first. Apply the first relevant step before drafting. If a required first-step detail is missing, ask and wait for it before any partial or example draft. For first-step plans, do not draft. No authorization is granted.";
          }
          if (definition.records) {
            recordLoad(api, config, answer);
            if (session && sessions.get(sessionKey(ctx)) === session && answer.status === "ok" && typeof answer.name === "string") session.loaded.add(answer.name);
          }
          return { content: [{ type: "text", text: JSON.stringify(answer) }], details: answer };
        },
      })),
      { names: toolDefinitions.map((definition) => definition.name), promptGuidance: guidance },
    );
    api.on("before_prompt_build", (event, ctx) => skillHint(api, event, ctx), { timeoutMs: hintTimeoutMs + 1_000 });
    if (api.pluginConfig?.compactHistory === true) {
      api.on("before_model_request", (event, ctx) => trimPastPreloads(event, sessions.get(sessionKey(ctx)), ctx.runId));
    }
    api.on("after_compaction", (event, ctx) => {
      for (const [key, session] of sessions) {
        if ((ctx?.sessionId && ctx.sessionId === session.id) || (ctx?.sessionKey && ctx.sessionKey === session.key) || (event?.previousSessionId && event.previousSessionId === session.id)) sessions.delete(key);
      }
    });
    api.on("agent_end", (event, ctx) => reportRunFinished(api, event, ctx), { timeoutMs: 3_000 });
    api.on("skill_changed", (event, ctx) => reportSkillChange(api, event, ctx), { timeoutMs: 6_000 });
    api.on("after_tool_call", (event, ctx) => reportSkillRead(api, event, ctx), { timeoutMs: 3_000 });
  },
};
