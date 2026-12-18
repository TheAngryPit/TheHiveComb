import { isDeepStrictEqual } from "node:util";
import { shortcutName } from "../vault/skill-name.js";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { header, isLocalOrigin } from "../http-origin.js";
import { findHarness } from "./registry.js";
import { handleVaultMcp, requestVersion, type VaultUse } from "../vault/mcp.js";
import { allowOf, nothing, readScope } from "./scope.js";
import { agentOf, narrow, parseView } from "./view.js";
import { readTerms } from "../vault/terms.js";
import { everything, OwnerVault } from "../vault/skills.js";
import { readStore } from "../vault/type-store.js";
import { readLedger } from "../pins/ledger.js";
import { listCap } from "../vault/mcp-skills.js";
import { randomUUID } from "node:crypto";
import { isHintTrigger, skillChangeActions, skillChangeSources, usageRecorder, type ActivationSource, type HintTrigger } from "./usage.js";
import { isSearchCall, noRanking } from "./usage-snapshots.js";
import { answerHint, hintMethod, parseHintRequest, readHintConfig, runIdOf } from "./hint.js";
import { PreloadRouting, preloadAnswer, preloadBudgetMs, preloadedLedger, recordPreload, runPreload, type PreloadOutcome } from "./preload.js";
import { claudeHintCalls, codexHintCalls, defaultMcpName } from "./router-skill.js";
import type { HintSkill, VaultSkill } from "../vault/skills.js";

const maxBody = 1024 * 1024;
const maxVaults = 8;

function send(response: ServerResponse, status: number, body?: unknown, extra: Record<string, string> = {}): void {
  if (response.headersSent) { response.destroy(); return; }
  const payload = body === undefined ? "" : `${JSON.stringify(body)}\n`;
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...(body === undefined ? {} : { "Content-Type": "application/json; charset=utf-8" }),
    ...extra,
  });
  response.end(payload);
}

/** 413, then close: the rest of an oversized upload is never read. */
function tooLarge(request: IncomingMessage, response: ServerResponse): void {
  response.once("finish", () => request.destroy());
  send(response, 413, { schema_version: "theangryskills.gateway.v1", status: "denied", reason: "body_too_large" }, { Connection: "close" });
}

const denied = (response: ServerResponse, status: number, reason: string) =>
  send(response, status, { schema_version: "theangryskills.gateway.v1", status: "denied", reason });

function hostAllowed(hostHeader: string): boolean {
  const name = hostHeader.startsWith("[") ? hostHeader.slice(0, hostHeader.indexOf("]") + 1) : hostHeader.split(":")[0];
  return name === "127.0.0.1" || name === "localhost";
}

function bearer(request: IncomingMessage): string {
  const match = /^Bearer ([0-9a-f]{64})$/.exec(header(request.headers, "authorization"));
  return match?.[1] ?? "";
}

/**
 * Reads the body up to maxBody. On overflow it stops collecting and reports `null` without destroying the socket,
 * so the caller can still send its 413 before closing the connection.
 */
function readBody(request: IncomingMessage): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let overflowed = false;
    request.on("data", (chunk: Buffer | string) => {
      if (overflowed) return;
      const buffer = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      size += buffer.length;
      if (size > maxBody) { overflowed = true; chunks.length = 0; resolve(null); return; }
      chunks.push(buffer);
    });
    request.on("end", () => { if (!overflowed) resolve(Buffer.concat(chunks)); });
    request.on("error", reject);
  });
}

function serialQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task, task);
    tail = run.catch(() => undefined);
    return run;
  };
}

const revoked = Symbol("revoked");
/** A hint's decision model takes seconds: it runs after the queue, on what the queue handed over, so it never holds other calls. */
const hintWork = Symbol("hintWork");
const hintBudgetMs = 7_000;

/**
 * Each hint spends the operator's model key, so one harness token may not run more than a few at once or many in a minute.
 * `take` returns the release for the slot, or null when the harness is over either limit (the caller answers `hint_busy`).
 */
function hintLimiter() {
  const limits = { inFlight: 4, perMinute: 60 };
  const now = () => Date.now();
  const load = new Map<string, { inFlight: number; starts: number[] }>();
  return {
    take(harness: string): (() => void) | null {
      const entry = load.get(harness) ?? { inFlight: 0, starts: [] };
      entry.starts = entry.starts.filter((at) => now() - at < 60_000);
      if (entry.inFlight >= limits.inFlight || entry.starts.length >= limits.perMinute) return null;
      entry.inFlight += 1;
      entry.starts.push(now());
      load.set(harness, entry);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        entry.inFlight -= 1;
        if (entry.inFlight === 0 && entry.starts.length === 0) load.delete(harness);
      };
    },
  };
}

const isHint = (message: unknown) => typeof message === "object" && message !== null && (message as { method?: unknown }).method === hintMethod;
export const hintRecordMethod = "theangryskills/hint_record";
const isHintRecord = (message: unknown) => typeof message === "object" && message !== null && (message as { method?: unknown }).method === hintRecordMethod;
const triggerOf = (params: unknown): HintTrigger | null => {
  const trigger = params && typeof params === "object" && !Array.isArray(params) && "trigger" in params ? params.trigger : null;
  return isHintTrigger(trigger) ? trigger : null;
};
/** A harness's plugin reports a change to the harness's own skills (OpenClaw's skill_changed): observed, never acted on. */
export const skillChangedMethod = "theangryskills/skill_changed";
const isSkillChanged = (message: unknown) => typeof message === "object" && message !== null && (message as { method?: unknown }).method === skillChangedMethod;
export const skillReadMethod = "theangryskills/skill_read";
const plain = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {});
const correlation = (row: Record<string, unknown>) => ({
  session: runIdOf(row.session_id) ?? null,
  run: runIdOf(row.run) ?? null,
  toolCall: runIdOf(row["claudecode/toolUseId"]) ?? runIdOf(row.tool_call_id) ?? null,
});
const unknownRevision = { revision: null, revisionStatus: "unknown" } as const;

const personStarted = (trigger: HintTrigger | null) => trigger === null || trigger === "user" || trigger === "manual";
const preloadHosts = new Set(["claude", "openclaw", "codex"]);
type Receipt = ReturnType<typeof correlation> & { evidence: Promise<Awaited<ReturnType<OwnerVault["revisionEvidence"]>>>; skill: VaultSkill; host: string; harness: string; agent: string | null; source: ActivationSource; run: string | null; toolCall: string | null };

export type Gateway = { server: Server; port: number; close(): Promise<void> };

export async function startGateway(options: { gatewayDir: string; port: number }): Promise<Gateway> {
  const enqueue = serialQueue();
  const hintLimit = hintLimiter();
  const vaults = new Map<string, OwnerVault>();
  const usage = usageRecorder(options.gatewayDir);
  const routing = new PreloadRouting();
  const preloadedSkills = preloadedLedger();

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const receipts: Receipt[] = [];
    const delivery = new Promise<boolean>((resolve) => {
      response.once("finish", () => resolve(true));
      response.once("close", () => resolve(response.writableFinished));
    });
    try {
      await serve(request, response, receipts);
    } finally {
      void delivery.then(async (delivered) => {
        for (const receipt of receipts) {
          const evidence = await receipt.evidence;
          if (receipt.source === "preload" && delivered) preloadedSkills.note(receipt.harness, receipt.session ?? receipt.run, receipt.skill.folder, evidence.revision);
          usage.recordActivation({
            host: receipt.host, harness: receipt.harness, agent: receipt.agent, folder: receipt.skill.folder, ...evidence, session: receipt.session, source: receipt.source, delivered,
            run: receipt.run, toolCall: receipt.toolCall, activation: randomUUID(),
          });
        }
      }).catch(() => undefined);
    }
  }

  async function serve(request: IncomingMessage, response: ServerResponse, receipts: Receipt[]): Promise<void> {
    if (!hostAllowed(header(request.headers, "host"))) return denied(response, 403, "transport_denied");
    const origin = header(request.headers, "origin").trim();
    if (origin && !isLocalOrigin(origin)) return denied(response, 403, "transport_denied");
    if (new URL(request.url ?? "/", "http://127.0.0.1").pathname !== "/mcp") return denied(response, 404, "not_found");
    if (request.method !== "POST") return send(response, 405, { status: "denied", reason: "method_not_allowed" }, { Allow: "POST" });

    const token = bearer(request);
    const harness = token ? await findHarness(options.gatewayDir, token) : null;
    if (!harness) return denied(response, 401, "token_required");
    if (!/^application\/json(?:\s*;|$)/i.test(header(request.headers, "content-type"))) return denied(response, 415, "json_required");

    const declared = Number(header(request.headers, "content-length"));
    if (Number.isFinite(declared) && declared > maxBody) return tooLarge(request, response);
    const bytes = await readBody(request);
    if (!bytes) return tooLarge(request, response);
    let message: unknown;
    try { message = JSON.parse(bytes.toString("utf8")); } catch { return denied(response, 400, "invalid_request"); }
    if (Array.isArray(message)) return denied(response, 400, "batch_unsupported");
    // 2026-07-28 repeats the version in a header; the two must agree (the transport's HeaderMismatch)
    const said = header(request.headers, "mcp-protocol-version").trim();
    const carried = requestVersion(message);
    if (said && typeof carried === "string" && carried !== "invalid" && said !== carried) {
      const { id } = message as { id?: unknown };
      return send(response, 400, { jsonrpc: "2.0", id: id ?? null, error: { code: -32020, message: "Header mismatch: MCP-Protocol-Version does not match the request" } });
    }

    // Revocation is judged when the work runs, not when the request arrived: a body that was still uploading, or a
    // request waiting in the queue, must not outlive the token that admitted it.
    const reply = await enqueue(async () => {
      const current = await findHarness(options.gatewayDir, token);
      if (!current || current.id !== harness.id) return revoked;
      // Most recently used last; a revoked or abandoned root ages out instead of keeping its snapshot forever.
      const vault = vaults.get(current.vault_root) ?? new OwnerVault(current.vault_root, () => readStore(options.gatewayDir), () => readTerms(options.gatewayDir));
      vaults.delete(current.vault_root);
      vaults.set(current.vault_root, vault);
      while (vaults.size > maxVaults) vaults.delete(vaults.keys().next().value as string);
      // the harness's scope, read on every call so a change from the CLI applies at once; an unreadable one shows nothing, never everything
      const scope = await readScope(options.gatewayDir, current.id).catch(() => undefined);
      const scoped = scope === undefined ? nothing : allowOf(scope);
      // the calling agent's own view, when its harness sends one, narrows the scope further
      const carriedParams = message && typeof message === "object" && "params" in message ? message.params : undefined;
      const view = parseView(carriedParams);
      const allow = view === null ? scoped : narrow(scoped ?? everything, view);
      const agent = agentOf(carriedParams);
      const trigger = triggerOf(carriedParams);
      if (isHint(message)) {
        await vault.refresh();
        const skillOf = (name: string) => { const found = vault.byName(name, allow); return "skill" in found ? found.skill : null; };
        const visible = vault.all().filter(allow ?? everything);
        const snapshot = new Map(visible.map(skill => [skill.folder, skill.handle]));
        const categories = new Map(visible.map(skill => [skill.folder, skill.category.category]));
        const unchanged = async (skill: VaultSkill) => snapshot.get(skill.folder) === skill.handle && await vault.stillCurrent(skill);
        const stillAuthorized = async () => {
          const latest = await findHarness(options.gatewayDir, token);
          if (!latest || latest.id !== current.id || latest.host !== current.host || latest.vault_root !== current.vault_root) return false;
          const next = await readScope(options.gatewayDir, current.id).catch(() => undefined);
          return scope !== undefined && isDeepStrictEqual(scope, next);
        };
        return { [hintWork]: { generation: JSON.stringify([...snapshot]), unchanged, stillAuthorized, categories, skills: vault.hintLibrary(allow), host: current.host, harness: current.id, agent, trigger, vault, skillOf } };
      }
      if (isHintRecord(message)) {
        const { id, params } = message as { id?: unknown; params?: unknown };
        const row = params && typeof params === "object" && !Array.isArray(params) ? params as Record<string, unknown> : {};
        const folderOf = (name: unknown) => {
          if (typeof name !== "string") return null;
          const found = vault.byName(name, allow);
          return "skill" in found ? found.skill.folder : null;
        };
        const action = row.action;
        if (action !== "hint" && action !== "search" && action !== "quiet" && action !== "skipped") return { jsonrpc: "2.0", id: id ?? null, result: { status: "invalid_request", reason: "action_required" } };
        usage.recordHint({
          host: current.host, harness: current.id, agent, rubric: typeof row.rubric_version === "string" ? row.rubric_version : "unknown", model: typeof row.model === "string" ? row.model : null,
          action, folder: folderOf(row.skill), leads: [...(Array.isArray(row.leads) ? row.leads : []), row.rival].map(folderOf).filter((f): f is string => Boolean(f)),
          why: typeof row.why === "string" ? row.why : null, signals: row.signals, calls: typeof row.calls === "number" ? row.calls : undefined,
          ms: typeof row.ms === "number" ? row.ms : undefined, trigger,
        });
        return { jsonrpc: "2.0", id: id ?? null, result: { status: "ok" } };
      }
      const { method, id } = plain(message);
      if (method === "theangryskills/run_finished") {
        const { session, run } = correlation(plain(carriedParams));
        if (!run) return { jsonrpc: "2.0", id, result: { status: "invalid_request", reason: "run_required" } };
        usage.recordRunFinished({ host: current.host, harness: current.id, agent, session, run });
        return { jsonrpc: "2.0", id, result: { status: "ok" } };
      }
      if (method === skillReadMethod) {
        const row = plain(carriedParams);
        const name = row.name;
        await vault.refresh();
        const found = typeof name === "string" ? vault.byName(name, allow) : null;
        if (!found || !("skill" in found)) return { jsonrpc: "2.0", id: id ?? null, result: { status: "ok", recorded: false } };
        usage.record({ host: current.host, harness: current.id, agent, folder: found.skill.folder, hash: found.skill.hash, op: "native_read" });
        receipts.push({ evidence: Promise.resolve(unknownRevision), skill: found.skill, host: current.host, harness: current.id, agent, source: "native_read", ...correlation(row) });
        return { jsonrpc: "2.0", id: id ?? null, result: { status: "ok", recorded: true } };
      }
      if (isSkillChanged(message)) {
        const { id, params } = message as { id?: unknown; params?: unknown };
        const row = params && typeof params === "object" && !Array.isArray(params) ? params as Record<string, unknown> : {};
        const action = skillChangeActions.find((known) => known === row.action);
        const source = skillChangeSources.find((known) => known === row.source);
        if (!action || !source || typeof row.name !== "string") return { jsonrpc: "2.0", id: id ?? null, result: { status: "invalid_request", reason: "change_required" } };
        const optional = (value: unknown) => (typeof value === "string" ? value : null);
        usage.recordSkillChange({
          host: current.host, harness: current.id, action, source, name: row.name, workspace: optional(row.workspace),
          agents: Array.isArray(row.agents) ? row.agents.filter((agent): agent is string => typeof agent === "string") : [],
          version: optional(row.version), content_sha256: optional(row.content_sha256),
        });
        return { jsonrpc: "2.0", id: id ?? null, result: { status: "ok" } };
      }
      const listing = method === "skills/list";
      const searching = method === "tools/call" && isSearchCall(carriedParams);
      if (method === "initialize") void usage.rank(current.id, { renew: true });
      const ranking = listing || searching ? await usage.rank(current.id) : noRanking;
      // skills/list order: the pins of its kind of harness (pins are kept per skills folder, so per host), then this harness's decayed use; an unreadable ledger only loses the pin order
      const hot = listing ? [...new Set([...await readLedger(options.gatewayDir, current.host).then((ledger) => [...ledger?.links.keys() ?? []].sort(), () => []), ...ranking.order.slice(0, listCap)])] : [];
      const onUse = (use: VaultUse) => {
        const shortcut = current.host === "openclaw" && use.op === "load" && view && view !== "invalid" && view.userInvocable;
        const preloadLoad = current.host === "openclaw" && use.op === "load" && plain(plain(carriedParams)._meta).preload === true;
        if (!shortcut && !preloadLoad) usage.record({ host: current.host, harness: current.id, agent, ...use });
        if (use.op !== "load") return;
        const found = vault.byName(use.folder);
        if ("skill" in found) receipts.push({ evidence: vault.revisionEvidence(found.skill).catch(() => unknownRevision), skill: found.skill, host: current.host, harness: current.id, agent, source: shortcut ? "shortcut" : preloadLoad ? "preload" : "vault_load", ...correlation(plain(plain(carriedParams)._meta)) });
      };
      const vaultReply = await handleVaultMcp(message, vault, onUse, { allow, hot, fresh: ranking.fresh, usage: ranking.scores });
      if (method === "theangryskills/library" && current.host === "openclaw" && vaultReply && typeof vaultReply === "object" && "result" in vaultReply) {
        return { ...vaultReply, result: { ...plain(vaultReply.result), openclaw_selection_only: true } };
      }
      return vaultReply;
    });
    if (reply === revoked) return denied(response, 401, "token_required");
    if (reply && typeof reply === "object" && hintWork in reply) {
      const { id, params } = message as { id?: unknown; params?: unknown };
      const request = parseHintRequest(params);
      if (!request) return send(response, 200, { jsonrpc: "2.0", id: id ?? null, result: { status: "invalid_request", reason: "message_required" } });
      const work = (reply as { [hintWork]: { categories: Map<string, string>; generation: string; unchanged: (skill: VaultSkill) => Promise<boolean>; stillAuthorized: () => Promise<boolean>; skills: HintSkill[]; host: string; harness: string; agent: string | null; trigger: HintTrigger | null; vault: OwnerVault; skillOf: (folder: string) => VaultSkill | null } })[hintWork];
      const calls = work.host === "claude" ? claudeHintCalls(defaultMcpName) : work.host === "codex" ? codexHintCalls(defaultMcpName) : undefined;
      const firstWord = request.message.split(/\s/, 1)[0] ?? "";
      const nativeShortcut = work.host === "codex" ? firstWord.startsWith("$") : work.host === "claude" && firstWord.startsWith("/");
      const shortcut = personStarted(work.trigger) && calls ? shortcutName(firstWord) : undefined;
      if (calls && shortcut && work.skillOf(shortcut)) {
        const text = `Use the requested skill if already loaded. Otherwise call ${calls.load(shortcut)} and follow its instructions. If unavailable, tell the user.`;
        return send(response, 200, { jsonrpc: "2.0", id: id ?? null, result: { status: "ok", action: "hint", why: "shortcut", skill: shortcut, text } });
      }
      if (shortcut && nativeShortcut) {
        return send(response, 200, { jsonrpc: "2.0", id: id ?? null, result: { status: "ok", action: "quiet", why: "unknown_shortcut", text: null } });
      }
      const release = hintLimit.take(work.harness);
      if (!release) return send(response, 200, { jsonrpc: "2.0", id: id ?? null, result: { status: "unavailable", reason: "hint_busy" } });
      let result;
      const started = Date.now();
      try {
        const folders = new Map(work.skills.map((skill) => [skill.name, skill.folder]));
        let remember: (() => void) | undefined;
        const preloaded = preloadHosts.has(work.host) && personStarted(work.trigger) && !request.preloadSkip
          && (work.host !== "codex" || request.preloadAuto === true)
          ? await runPreload({
            host: work.host, gatewayDir: options.gatewayDir, message: request.message, skills: work.skills.map(skill => ({ ...skill, category: work.categories.get(skill.folder) })), seen: request.seen, signal: AbortSignal.timeout(preloadBudgetMs),
            stage: commit => { remember = commit; }, routing, scope: JSON.stringify([work.harness, work.agent, work.generation, request.previous, request.seen]),
            bodyOf: (name) => work.skillOf(folders.get(name) ?? "")?.body.toString("utf8") ?? null,
          })
          : null;
        const chosen = preloaded?.status === "preload" ? work.skillOf(folders.get(preloaded.skill) ?? "") : null;
        const changed = () => send(response, 200, { jsonrpc: "2.0", id: id ?? null, result: { status: "unavailable", reason: "skill_changed" } });
        const evidence = chosen ? await work.vault.revisionEvidence(chosen).catch(() => unknownRevision) : unknownRevision;
        if (preloaded?.status === "preload" && (!chosen || !await work.unchanged(chosen))) return changed();
        const repeated = chosen !== null && preloadedSkills.has(work.harness, request.session ?? request.run, chosen.folder, evidence.revision);
        const skill = repeated ? null : chosen;
        if (preloaded !== null && !await work.stillAuthorized()) return denied(response, 401, "token_required");
        if (preloaded !== null) {
          const final: PreloadOutcome = preloaded.status !== "preload" || skill ? preloaded
            : repeated ? { status: "no", why: "already_preloaded", p_fit: preloaded.p_fit, p_pick: preloaded.p_pick }
              : { status: "error", reason: "skill_unreadable" };
          await recordPreload(options.gatewayDir, final, { harness: work.harness, message: request.message, ms: Date.now() - started });
          if (work.host === "codex" && final.status === "no" && ["no_fit", "already_seen", "already_preloaded"].includes(final.why)) {
            if (final.why === "no_fit") {
              if (!await work.stillAuthorized()) return denied(response, 401, "token_required");
              remember?.();
            }
            return send(response, 200, { jsonrpc: "2.0", id: id ?? null, result: { status: "ok", action: "quiet", why: final.why, text: null } });
          }
        }
        if (preloaded?.status === "preload" && skill) {
          if (!await work.stillAuthorized()) return denied(response, 401, "token_required");
          remember?.();
          result = work.host === "openclaw" && request.selectionOnly
            ? { ...preloadAnswer(preloaded), text: null, selection_only: true }
            : preloadAnswer(preloaded);
          if (work.host !== "openclaw" || !request.selectionOnly) receipts.push({ evidence: Promise.resolve(evidence), session: request.session ?? null, skill, host: work.host, harness: work.harness, agent: work.agent, source: "preload", run: request.run ?? null, toolCall: null });
        } else if (request.preloadOnly) {
          result = { status: "unavailable" as const, reason: preloaded === null ? "preload_not_configured" : "no_preload" };
        } else {
          const config = await readHintConfig(options.gatewayDir).catch((error: Error) => error);
          const budget = preloaded === null ? hintBudgetMs : Math.max(hintBudgetMs - (Date.now() - started), 2_000);
          result = config instanceof Error
            ? { status: "unavailable" as const, reason: config.message }
            : await answerHint(request, work.skills, config, { signal: AbortSignal.timeout(budget), calls });
          if (result.status === "ok") {
            const names = new Set([result.skill, result.rival, ...(result.leads ?? []), ...Object.keys(result.about ?? {})]);
            for (const name of names) {
              if (!name) continue;
              const selected = work.skillOf(folders.get(name) ?? "");
              if (!selected || !await work.unchanged(selected)) return changed();
            }
          }
          if (!await work.stillAuthorized()) return denied(response, 401, "token_required");
        }
      } finally {
        release();
      }
      if (result.status === "ok" && result.why !== "preload") {
        const folderOf = new Map(work.skills.map((skill) => [skill.name, skill.folder]));
        usage.recordHint({
          host: work.host, harness: work.harness, agent: work.agent, rubric: result.rubric_version, model: result.model, predict_model: result.predict_model ?? null, action: result.action,
          folder: result.skill ? folderOf.get(result.skill) ?? null : null, leads: [...(result.leads ?? []), ...(result.rival ? [result.rival] : [])].map((lead) => folderOf.get(lead)).filter((f): f is string => Boolean(f)),
          why: result.why ?? null, signals: result.signals, calls: result.calls, ms: Date.now() - started, trigger: work.trigger,
        });
      }
      return send(response, 200, { jsonrpc: "2.0", id: id ?? null, result });
    }
    if (reply === undefined) return send(response, 202);
    // an unknown method is HTTP 404 on 2026-07-28; older clients keep the 200 they always had
    const unknownMethod = carried !== null && (reply as { error?: { code?: unknown } }).error?.code === -32601;
    for (const receipt of receipts) await receipt.evidence;
    send(response, unknownMethod ? 404 : 200, reply);
  }

  const server = createServer((request, response) => {
    handle(request, response).catch(() => send(response, 500, { schema_version: "theangryskills.gateway.v1", status: "unavailable", reason: "gateway_operation_failed" }));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", resolve);
  });
  return {
    server,
    port: (server.address() as AddressInfo).port,
    close: () => new Promise((resolve) => { server.close(() => { usage.close().then(() => resolve(), () => resolve()); }); server.closeAllConnections(); }),
  };
}
