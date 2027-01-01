import { hasDecisions, readDecisions, recordDecision, type DecisionOrigin } from "./decision-export.js";
import type { DecisionInference } from "./decision-inference.js";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { openDatabase } from "../sqlite.js";
import { folderNamePattern } from "../vault/names.js";
import { assertTrustedGatewayDir, prepareGatewayDir } from "./registry.js";
import { freshSkills, hasColumn, skillScores } from "./usage-scores.js";
import { scoreHalfLifeMs } from "../vault/usage-rank.js";
import { noRanking, RankSnapshots, type RankSnapshot } from "./usage-snapshots.js";

/**
 * Which skills are actually asked for through the gateway: one row per `load`, `describe` or `read_resource`, and one per
 * `native_read` (a vault skill the harness read from its own skill list, reported by its plugin), and nothing else. A row holds the host (claude, codex...), the enrolled harness that asked (its registry id, so two Claude installs are told
 * apart), the vault folder, the skill's content hash, the operation and the time: never a search query, an argument, or any skill
 * content. Rows written before the harness was recorded (schema 1) have none, and are never attributed to one. One private SQLite file (node:sqlite) in the gateway folder:
 * the daemon appends while a CLI reads, which is what SQLite's WAL mode is for.
 *
 * It sees only what goes through the gateway. A skill pinned into a harness's own folder is loaded by the harness itself
 * and never reaches this, so "no loads" says nothing about how much a pinned skill is used.
 */
export const usageFileName = "usage.sqlite";
export const operations = ["load", "describe", "read_resource", "native_read"] as const;
export type Operation = typeof operations[number];
/** `agent` is the harness's own agent (OpenClaw's agent id), when it names one: several agents share one enrolled harness. */
export type Use = { host: string; harness?: string; agent?: string | null; folder: string; hash: string; op: Operation };
export type UsageRow = { folder: string; loads: number; describes: number; reads: number; last_at: number };
export type HintDecision = {
  host: string; harness?: string; agent?: string | null; rubric: string; model: string | null; predict_model?: string | null; action: "hint" | "search" | "quiet" | "skipped";
  folder?: string | null; leads?: string[]; why?: string | null; signals?: unknown; calls?: number; ms?: number; trigger?: string | null; session?: string | null; revision?: string | null; recipientHash?: string | null;
};
/** What started a turn: `user` and `manual` are a person; `agent` is another session or subagent and `system` an OpenClaw handoff (from the turn's input provenance); the rest are OpenClaw's own automated triggers. */
export const hintTriggers = ["user", "cron", "heartbeat", "event", "manual", "memory", "overflow", "agent", "system"] as const;
export type HintTrigger = typeof hintTriggers[number];
export const isHintTrigger = (value: unknown): value is HintTrigger => hintTriggers.some((known) => known === value);
/** What a harness's plugin reported changing in the harness's own skills (OpenClaw's `skill_changed`): never a vault change. */
export const skillChangeActions = ["created", "updated", "removed"] as const;
export const skillChangeSources = ["workshop", "clawhub", "source-install", "upload", "plugin"] as const;
export type SkillChange = {
  at: number; action: typeof skillChangeActions[number]; source: typeof skillChangeSources[number]; name: string;
  /** The workspace folder's own name (`workspace`, `workspace-agent-alpha`), not its path. */
  workspace: string | null; agents: string[]; version: string | null; content_sha256: string | null;
};
export type SkillChangeReport = Omit<SkillChange, "at"> & { host: string; harness?: string };
/** `decisions` and the breakdowns count real decisions only. `skipped` counts turns no judge answered: an outage, not a decision. */
export type HintStats = {
  decisions: number; skipped: number; with_agent: number; observed_ms: number;
  actions: Record<string, number>; loads_by_action: Record<string, number>; outcomes: Record<string, number>;
  why: Record<string, number>; triggers: Record<string, number>;
};

export function emptyHintStats(): HintStats {
  return { decisions: 0, skipped: 0, with_agent: 0, observed_ms: 0, actions: {}, loads_by_action: {}, outcomes: {}, why: {}, triggers: {} };
}

/**
 * One row per activation of a skill: the preload that put its text in a prompt, a load through the vault, or a read of the harness's own
 * copy. It is a receipt, kept apart from `skill_use` so that nothing here moves a ranking. `delivered` is true only when the reply that
 * carried the activation was fully handed to the host. A run id and a tool call id are the host's own, or none: a preload has no tool call.
 */
export const activationSources = ["preload", "shortcut", "vault_load", "native_read"] as const;
export type ActivationSource = typeof activationSources[number];
export const revisionStatuses = ["complete", "partial", "unknown"] as const;
export type RevisionStatus = typeof revisionStatuses[number];
export type Activation = {
  host: string; harness?: string; agent?: string | null; folder: string; revision: string | null; source: ActivationSource; delivered: boolean;
  run: string | null; toolCall: string | null; activation: string; session?: string | null; revisionStatus?: RevisionStatus; recipientHash?: string | null;
};
export type RunFinished = { host: string; harness: string; agent?: string | null; session: string | null; run: string };
export type ActivationReceipt = {
  at: number; host: string; harness: string | null; agent: string | null; session_id: string | null; run_id: string | null;
  skill_id: string; skill_revision: string | null; revision_status: RevisionStatus; activation_id: string; activation_source: ActivationSource;
  tool_call_id: string | null; delivered: number;
};
export type RunFinishedReceipt = { at: number; host: string; harness: string; agent: string | null; session_id: string | null; run_id: string };
const nullableString = (value: unknown): value is string | null => value === null || typeof value === "string";
function isActivationReceipt(row: Record<string, SQLOutputValue>): row is Record<string, SQLOutputValue> & ActivationReceipt {
  return typeof row.at === "number" && typeof row.host === "string" && nullableString(row.harness) && nullableString(row.agent)
    && nullableString(row.session_id) && nullableString(row.run_id) && typeof row.skill_id === "string" && nullableString(row.skill_revision)
    && revisionStatuses.some((status) => status === row.revision_status) && typeof row.activation_id === "string"
    && activationSources.some((source) => source === row.activation_source) && nullableString(row.tool_call_id)
    && (row.delivered === 0 || row.delivered === 1);
}
function isRunFinishedReceipt(row: Record<string, SQLOutputValue>): row is Record<string, SQLOutputValue> & RunFinishedReceipt {
  return typeof row.at === "number" && typeof row.host === "string" && typeof row.harness === "string" && nullableString(row.agent)
    && nullableString(row.session_id) && typeof row.run_id === "string";
}

const schemaVersion = 8;
const privatePilotVersion = 9;
const attributionColumns: Array<[string, string]> = [
  ["hint_decision", "session_id"], ["hint_decision", "skill_revision"],
  ["hint_decision", "recipient_hash"], ["skill_activation", "recipient_hash"],
];
function hasAttributionColumns(db: DatabaseSync): boolean {
  return attributionColumns.every(([table, column]) => hasColumn(db, table, column));
}

function readSchemaVersion(db: DatabaseSync): number {
  const version = db.prepare("PRAGMA user_version").get()?.user_version;
  if (typeof version !== "number" || version < 0 || version > privatePilotVersion) throw new Error("usage_store_version");
  if (version === privatePilotVersion && !hasAttributionColumns(db)) throw new Error("usage_store_schema");
  return version;
}

export const followWindowMs = 15 * 60 * 1000;
const maxSignalsChars = 8_000;
const hintTableSql = `CREATE TABLE IF NOT EXISTS hint_decision (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, host TEXT NOT NULL, harness TEXT,
    rubric TEXT NOT NULL, model TEXT, predict_model TEXT, action TEXT NOT NULL, folder TEXT, leads TEXT, why TEXT, signals TEXT, calls INTEGER,
    ms INTEGER, loaded_folder TEXT, loaded_at INTEGER, outcome TEXT, agent TEXT, trigger TEXT, session_id TEXT, skill_revision TEXT, recipient_hash TEXT);
  CREATE INDEX IF NOT EXISTS hint_decision_harness ON hint_decision (harness, at);
  CREATE INDEX IF NOT EXISTS hint_decision_at ON hint_decision (at);`;
const changeTableSql = `CREATE TABLE IF NOT EXISTS skill_change (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, host TEXT NOT NULL, harness TEXT,
    action TEXT NOT NULL, source TEXT NOT NULL, name TEXT NOT NULL, workspace TEXT, agents TEXT, version TEXT, content_sha256 TEXT);
  CREATE INDEX IF NOT EXISTS skill_change_host ON skill_change (host, at);`;
const activationTableSql = `CREATE TABLE IF NOT EXISTS skill_activation (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, host TEXT NOT NULL, harness TEXT, agent TEXT,
    session_id TEXT, run_id TEXT, recipient_hash TEXT, skill_id TEXT NOT NULL, skill_revision TEXT, revision_status TEXT NOT NULL DEFAULT 'unknown', activation_id TEXT NOT NULL, activation_source TEXT NOT NULL, tool_call_id TEXT, delivered INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS skill_activation_at ON skill_activation (at);
  CREATE INDEX IF NOT EXISTS skill_activation_skill ON skill_activation (skill_id, at);
  CREATE INDEX IF NOT EXISTS skill_activation_receipt ON skill_activation (harness, run_id, host, agent, session_id, activation_source, skill_id, skill_revision, tool_call_id);
  CREATE TABLE IF NOT EXISTS run_finished (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, host TEXT NOT NULL, harness TEXT NOT NULL, agent TEXT, session_id TEXT, run_id TEXT NOT NULL);
  CREATE UNIQUE INDEX IF NOT EXISTS run_finished_identity ON run_finished (host, harness, COALESCE(agent, ''), COALESCE(session_id, ''), run_id);`;
const retentionMs = 180 * 24 * 60 * 60 * 1000;
const maxRows = 1_000_000;
const maintenanceBatch = 2000;
const hostPattern = /^[a-z][a-z0-9-]{0,31}$/;
const harnessPattern = /^[a-z][a-z0-9-]{0,31}-[0-9a-f]{16}$/;
export const isHarnessId = (value: string): boolean => harnessPattern.test(value);
const hashPattern = /^[0-9a-f]{32}$/;
const agentPattern = /^[A-Za-z0-9._-]{1,64}$/;
const revisionPattern = /^sha256:[0-9a-f]{64}$/;
const activationPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hostIdPattern = /^[A-Za-z0-9._:-]{1,128}$/;
export const receiptCallId = (host: string, value: unknown): string | null =>
  typeof value === "string" && value.length <= 128 && (hostIdPattern.test(value)
    || (host === "openclaw" && /^[A-Za-z0-9._:-]+\|[A-Za-z0-9._:-]+$/.test(value))) ? value : null;
export const usagePath = (gatewayDir: string) => path.join(gatewayDir, usageFileName);

/** The file must be ours, a regular file, private, and not reached through a symlink. */
async function checkFile(file: string): Promise<boolean> {
  const stat = await fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!stat) return false;
  if (!stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o077)) throw new Error("usage_store_untrusted");
  return true;
}

/** What a file is, so that the file SQLite opened by name can be compared with the file that was checked. */
const identityOf = (stat: { dev: number; ino: number }) => `${stat.dev}:${stat.ino}`;

/**
 * SQLite opens a database by name, so a check of the name and the open are two steps. After the open the name is looked at
 * again: if it now leads to a different file, or to anything that is not our private regular file, the store is refused.
 */
async function confirmOpened(file: string, before: string): Promise<void> {
  const after = await fs.lstat(file);
  if (!after.isFile() || after.uid !== process.getuid?.() || (after.mode & 0o077) || identityOf(after) !== before) throw new Error("usage_store_untrusted");
}

export class UsageStore {
  private agentColumn: boolean | null = null;

  /** `version` is the file's schema: a reader may open a schema-1 file it cannot migrate, and then knows no harness. */
  private constructor(private readonly db: DatabaseSync, readonly writable: boolean, readonly version: number) {}

  /** For the daemon and anything that writes: creates the file (private) and the schema if they are not there yet. */
  static async openWritable(gatewayDir: string, busyTimeoutMs = 3000): Promise<UsageStore> {
    const dir = await prepareGatewayDir(gatewayDir);
    const file = usagePath(dir);
    if (!(await checkFile(file))) {
      // Created by us, private from the first byte, before SQLite ever sees it.
      const handle = await fs.open(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error;
        return null;
      });
      await handle?.close();
      await checkFile(file);
    }
    const checked = identityOf(await fs.lstat(file));
    const db = openDatabase(file, { waitMs: Math.max(0, Math.floor(busyTimeoutMs)) });
    try {
      await confirmOpened(file, checked);
      let version = readSchemaVersion(db);
      db.exec("PRAGMA journal_mode = WAL");
      db.exec("PRAGMA synchronous = NORMAL");
      if (version < schemaVersion || (version === schemaVersion && !hasAttributionColumns(db))) {
        db.exec("BEGIN IMMEDIATE");
        try {
          version = readSchemaVersion(db);
          if (version === 0) {
            db.exec(`CREATE TABLE IF NOT EXISTS skill_use (at INTEGER NOT NULL, host TEXT NOT NULL, folder TEXT NOT NULL, hash TEXT NOT NULL, op TEXT NOT NULL, harness TEXT, agent TEXT);
              CREATE INDEX IF NOT EXISTS skill_use_at ON skill_use (at);
              CREATE INDEX IF NOT EXISTS skill_use_folder ON skill_use (folder, at);
              CREATE INDEX IF NOT EXISTS skill_use_harness ON skill_use (harness, at);
              ${hintTableSql} ${changeTableSql} ${activationTableSql}`);
          } else if (version < schemaVersion) {
            if (version <= 6 && !hasColumn(db, "skill_use", "harness")) db.exec("ALTER TABLE skill_use ADD COLUMN harness TEXT; CREATE INDEX IF NOT EXISTS skill_use_harness ON skill_use (harness, at)");
            if (version <= 6 && !hasColumn(db, "skill_use", "agent")) db.exec("ALTER TABLE skill_use ADD COLUMN agent TEXT");
            if (version === 7) {
              if (!hasColumn(db, "skill_activation", "session_id")) db.exec("ALTER TABLE skill_activation ADD COLUMN session_id TEXT");
              if (!hasColumn(db, "skill_activation", "revision_status")) db.exec("ALTER TABLE skill_activation ADD COLUMN revision_status TEXT NOT NULL DEFAULT 'unknown'");
            }
            db.exec(`${hintTableSql} ${changeTableSql} ${activationTableSql}`);
            if (!hasColumn(db, "hint_decision", "agent")) db.exec("ALTER TABLE hint_decision ADD COLUMN agent TEXT");
            if (!hasColumn(db, "hint_decision", "trigger")) db.exec("ALTER TABLE hint_decision ADD COLUMN trigger TEXT");
          }
          if (version <= schemaVersion) {
            for (const [table, column] of attributionColumns) {
              if (!hasColumn(db, table, column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`);
            }
            if (version < schemaVersion) {
              db.exec(`PRAGMA user_version = ${schemaVersion}`);
              version = schemaVersion;
            }
          }
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      }
      return new UsageStore(db, true, version);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  /** For reading only: no file means no usage yet (null), and nothing is created. */
  static async openReadOnly(gatewayDir: string): Promise<UsageStore | null> {
    // The same trust the writer demands of the gateway folder: ours, private, no foreign-writable or symlinked ancestor.
    try {
      await assertTrustedGatewayDir(gatewayDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    const file = usagePath(gatewayDir);
    if (!(await checkFile(file))) return null;
    const checked = identityOf(await fs.lstat(file));
    const db = openDatabase(file, { readOnly: true, waitMs: 3000 });
    try {
      await confirmOpened(file, checked);
      const version = readSchemaVersion(db);
      if (version === 0) throw new Error("usage_store_version");
      return new UsageStore(db, false, version);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  decisionInference(start:number,end:number) { return readDecisions(this.db,start,end); }

  measureDecision(event:DecisionInference, origin:DecisionOrigin, at:number) {
    try { recordDecision(this.db, event, origin, at); } catch {}
  }

  /** Records one use. Anything that is not exactly what a use looks like is ignored, never stored. */
  record(use: Use, at: number = Date.now()): void {
    if (!hostPattern.test(use.host) || !folderNamePattern.test(use.folder) || !hashPattern.test(use.hash) || !operations.includes(use.op)) return;
    const harness = use.harness && harnessPattern.test(use.harness) ? use.harness : null;
    const agent = use.agent && agentPattern.test(use.agent) ? use.agent : null;
    this.db.prepare("INSERT INTO skill_use (at, host, folder, hash, op, harness, agent) VALUES (?, ?, ?, ?, ?, ?, ?)").run(at, use.host, use.folder, use.hash, use.op, harness, agent);
  }

  recordHint(decision: HintDecision, at: number = Date.now()): void {
    if (this.version < 3 || !hostPattern.test(decision.host) || !["hint", "search", "quiet", "skipped"].includes(decision.action)) return;
    const harness = decision.harness && harnessPattern.test(decision.harness) ? decision.harness : null;
    const folder = decision.folder && folderNamePattern.test(decision.folder) ? decision.folder : null;
    const leads = (decision.leads ?? []).filter((lead) => folderNamePattern.test(lead)).slice(0, 10);
    const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : null);
    const json = decision.signals === undefined ? null : JSON.stringify(decision.signals);
    const signals = json && json.length <= maxSignalsChars ? json : null;
    const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null);
    const agent = decision.agent && agentPattern.test(decision.agent) ? decision.agent : null;
    const trigger = isHintTrigger(decision.trigger) ? decision.trigger : null;
    this.db.prepare(`INSERT INTO hint_decision (at, host, harness, agent, rubric, model, predict_model, action, folder, leads, why, signals, calls, ms, trigger, session_id, skill_revision, recipient_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(at, decision.host, harness, agent, text(decision.rubric, 40) ?? "unknown", text(decision.model, 100), text(decision.predict_model, 200),
      decision.action, folder, leads.length ? JSON.stringify(leads) : null, text(decision.why, 60), signals, number(decision.calls), number(decision.ms), trigger, decision.session && hostIdPattern.test(decision.session) ? decision.session : null, decision.revision && revisionPattern.test(decision.revision) ? decision.revision : null, decision.recipientHash ?? null);
  }

  recordSkillChange(change: SkillChangeReport, at: number = Date.now()): void {
    if (this.version < 4 || !hostPattern.test(change.host) || !skillChangeActions.includes(change.action) || !skillChangeSources.includes(change.source)
      || !folderNamePattern.test(change.name)) return;
    const harness = change.harness && harnessPattern.test(change.harness) ? change.harness : null;
    const workspace = change.workspace && folderNamePattern.test(change.workspace) ? change.workspace : null;
    const agents = change.agents.filter((agent) => agentPattern.test(agent)).slice(0, 50);
    const version = typeof change.version === "string" && change.version.length <= 64 ? change.version : null;
    const sha = change.content_sha256 && /^sha256:[0-9a-f]{64}$/.test(change.content_sha256) ? change.content_sha256 : null;
    this.db.prepare(`INSERT INTO skill_change (at, host, harness, action, source, name, workspace, agents, version, content_sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(at, change.host, harness, change.action, change.source, change.name, workspace, agents.length ? JSON.stringify(agents) : null, version, sha);
  }

  recordActivation(activation: Activation, at: number = Date.now(), use?: Use): void {
    if (this.version < 8 || !hostPattern.test(activation.host) || !folderNamePattern.test(activation.folder) || !activationPattern.test(activation.activation)
      || !activationSources.includes(activation.source) || (activation.revisionStatus !== undefined && !revisionStatuses.includes(activation.revisionStatus))) return;
    const harness = activation.harness && harnessPattern.test(activation.harness) ? activation.harness : null;
    const agent = activation.agent && agentPattern.test(activation.agent) ? activation.agent : null;
    const revision = activation.revision && revisionPattern.test(activation.revision) ? activation.revision : null;
    if (activation.revisionStatus === "complete" && revision === null) return;
    const run = activation.run && hostIdPattern.test(activation.run) ? activation.run : null;
    const fromPrompt = activation.source === "preload" || activation.source === "shortcut";
    const toolCall = fromPrompt ? null : receiptCallId(activation.host, activation.toolCall);
    const session = activation.session && hostIdPattern.test(activation.session) ? activation.session : null;
    const revisionStatus = activation.revisionStatus ?? "unknown";
    const recipientHash = activation.recipientHash && /^[a-f0-9]{64}$/.test(activation.recipientHash) ? activation.recipientHash : null;
    const delivered = activation.delivered ? 1 : 0;
    const insert = () => this.db.prepare(`INSERT INTO skill_activation (at, host, harness, agent, session_id, run_id, skill_id, skill_revision, revision_status, activation_id, activation_source, tool_call_id, delivered, recipient_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(at, activation.host, harness, agent, session, run, activation.folder, revision, revisionStatus, activation.activation, activation.source, toolCall, delivered, recipientHash);
    if (!harness || !run || (!toolCall && !fromPrompt)) {
      this.db.exec("BEGIN IMMEDIATE");
      try { insert(); if (use && delivered) this.record(use, at); this.db.exec("COMMIT"); }
      catch (error) { this.db.exec("ROLLBACK"); throw error; }
      return;
    }
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const identity = `host = ? AND harness = ? AND agent IS ? AND session_id IS ? AND run_id = ? AND activation_source = ? AND skill_id = ? AND skill_revision IS ? AND tool_call_id IS ? AND recipient_hash IS ?`;
      const values = [activation.host, harness, agent, session, run, activation.source, activation.folder, revision, toolCall, recipientHash];
      const existing = this.db.prepare(`SELECT id, delivered FROM skill_activation WHERE ${identity} LIMIT 1`).get(...values);
      if (use && delivered && (!existing || existing.delivered === 0)) {
        this.record(use, at);
        if (activation.source === "vault_load" && revisionStatus === "complete" && revision && session && agent && harness) this.settleHint(activation.host, harness, agent, session, recipientHash, use.folder, revision, at);
      }
      if (existing) {
        this.db.prepare(`UPDATE skill_activation SET delivered = MAX(delivered, ?) WHERE ${identity}`).run(delivered, ...values);
      } else {
        insert();
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  recordRunFinished(finish: RunFinished, at: number = Date.now()): void {
    if (this.version < 8 || !hostPattern.test(finish.host) || !harnessPattern.test(finish.harness)
      || (finish.session !== null && !hostIdPattern.test(finish.session)) || !hostIdPattern.test(finish.run)) return;
    const agent = finish.agent && agentPattern.test(finish.agent) ? finish.agent : null;
    this.db.prepare(`INSERT INTO run_finished (at, host, harness, agent, session_id, run_id) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT DO UPDATE SET at = MAX(run_finished.at, excluded.at)`)
      .run(at, finish.host, finish.harness, agent, finish.session, finish.run);
  }

  replayRun(harness: string, run: string): { activations: ActivationReceipt[]; finished: RunFinishedReceipt | null } {
    if (this.version < 8 || !harnessPattern.test(harness) || !hostIdPattern.test(run)) return { activations: [], finished: null };
    const activations = this.db.prepare(`SELECT at, host, harness, agent, session_id, run_id, skill_id, skill_revision, revision_status,
      activation_id, activation_source, tool_call_id, delivered FROM skill_activation WHERE harness = ? AND run_id = ? ORDER BY at, id`)
      .all(harness, run).filter(isActivationReceipt);
    const row = this.db.prepare(`SELECT at, host, harness, agent, session_id, run_id FROM run_finished WHERE harness = ? AND run_id = ? ORDER BY at DESC, id DESC LIMIT 1`)
      .get(harness, run);
    const finished = row && isRunFinishedReceipt(row) ? row : null;
    return { activations, finished: finished ?? null };
  }

  shadowEvidence(harness: string, sinceMs: number, nowMs: number): import("./shadow-rank.js").ShadowEvidence {
    const empty = { counts: { receipts: 0, eligible: 0, undelivered: 0, incomplete_revision: 0, missing_run: 0, unfinished_run: 0, duplicate: 0 }, rows: [] };
    if (this.version < 8 || !harnessPattern.test(harness)) return empty;
    const scoped = `WITH scoped AS (
      SELECT a.id AS receipt_id, a.at, a.host, a.harness, a.agent, a.session_id, a.run_id, a.skill_id, a.skill_revision, a.revision_status, a.delivered,
        CASE WHEN a.delivered <> 1 THEN 'undelivered'
          WHEN a.revision_status <> 'complete' OR a.skill_revision IS NULL THEN 'incomplete_revision'
          WHEN a.run_id IS NULL THEN 'missing_run'
          WHEN NOT EXISTS (SELECT 1 FROM run_finished f WHERE f.host = a.host AND f.harness = a.harness
            AND COALESCE(f.agent, '') = COALESCE(a.agent, '') AND COALESCE(f.session_id, '') = COALESCE(a.session_id, '')
            AND f.run_id = a.run_id AND f.at >= a.at AND f.at <= :nowMs) THEN 'unfinished_run'
          ELSE 'eligible' END AS evidence_state
      FROM skill_activation a WHERE a.harness = :harness AND a.at >= :sinceMs AND a.at <= :nowMs
    ), eligible AS (SELECT * FROM scoped WHERE evidence_state = 'eligible'), ranked AS (
      SELECT *, ROW_NUMBER() OVER (PARTITION BY host, harness, agent, session_id, run_id, skill_id, skill_revision ORDER BY at, receipt_id) AS occurrence
      FROM eligible
    )`;
    const results = this.db.prepare(`${scoped} SELECT 'counts' AS kind, COUNT(*) AS receipts,
      SUM(evidence_state = 'undelivered') AS undelivered, SUM(evidence_state = 'incomplete_revision') AS incomplete_revision,
      SUM(evidence_state = 'missing_run') AS missing_run, SUM(evidence_state = 'unfinished_run') AS unfinished_run,
      SUM(evidence_state = 'eligible') AS eligible_rows,
      (SELECT COUNT(*) FROM ranked WHERE occurrence > 1) AS duplicate,
      NULL AS skill, NULL AS revision, NULL AS score, NULL AS runs FROM scoped
      UNION ALL SELECT 'score', NULL, NULL, NULL, NULL, NULL, NULL, NULL, skill_id, skill_revision,
      SUM(power(2.0, -MAX(0, :now - at) / :halfLife)), COUNT(*)
      FROM ranked WHERE occurrence = 1 GROUP BY skill_id, skill_revision`)
      .all({ now: nowMs, halfLife: scoreHalfLifeMs, harness, sinceMs, nowMs });
    const rawCounts = results.find((row) => row.kind === "counts");
    const validRows = results.filter((row): row is typeof row & { skill: string; revision: string; score: number; runs: number } =>
      row.kind === "score" && typeof row.skill === "string" && typeof row.revision === "string" && typeof row.score === "number" && typeof row.runs === "number")
      .map(({ skill, revision, score, runs }) => Object.assign(Object.create(null), { skill, revision, score, runs }));
    const number = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) ? value : 0;
    const counts = rawCounts ?? {};
    const duplicates = number(counts.duplicate);
    return { counts: { receipts: number(counts.receipts), eligible: Math.max(0, number(counts.eligible_rows) - duplicates), undelivered: number(counts.undelivered),
      incomplete_revision: number(counts.incomplete_revision), missing_run: number(counts.missing_run), unfinished_run: number(counts.unfinished_run), duplicate: duplicates }, rows: validRows };
  }

  /** The changes a harness reported, newest first; none on a file older than schema 4. */
  skillChanges(options: { sinceMs: number; host: string; limit: number }): SkillChange[] {
    if (this.version < 4) return [];
    const rows = this.db.prepare(`SELECT at, action, source, name, workspace, agents, version, content_sha256 FROM skill_change WHERE host = ? AND at >= ?
      ORDER BY at DESC, id DESC LIMIT ?`).all(options.host, options.sinceMs, options.limit) as Array<Omit<SkillChange, "agents"> & { agents: string | null }>;
    return rows.map((row) => ({ ...row, agents: row.agents ? JSON.parse(row.agents) as string[] : [] }));
  }

  private settleHint(host: string, harness: string, agent: string, session: string, recipientHash: string | null, folder: string, revision: string, at: number): void {
    const row = this.db.prepare(`SELECT id FROM hint_decision WHERE host = ? AND harness = ? AND at BETWEEN ? AND ?
      AND loaded_at IS NULL AND agent = ? AND session_id = ? AND recipient_hash IS ? AND action = 'hint' AND folder = ? AND skill_revision = ?
      ORDER BY at DESC, id DESC LIMIT 1`).get(host, harness, at - followWindowMs, at, agent, session, recipientHash, folder, revision);
    if (row) this.db.prepare("UPDATE hint_decision SET loaded_folder = ?, loaded_at = ?, outcome = 'followed' WHERE id = ?").run(folder, at, row.id);
  }

  hintStats(sinceMs: number, only: { trigger?: HintTrigger; host?: string } = {}): HintStats {
    const stats = emptyHintStats();
    if (this.version < 3 || (only.trigger && this.version < 6)) return stats;
    const filters: Array<[string, string | number]> = [["at >= ?", sinceMs]];
    if (only.trigger) filters.push(["trigger = ?", only.trigger]);
    if (only.host) filters.push(["host = ?", only.host]);
    const where = filters.map(([clause]) => clause).join(" AND ");
    const args = filters.map(([, value]) => value);
    const rows = this.db.prepare(`SELECT action, outcome, why, ${this.version >= 6 ? "trigger" : "NULL"} AS origin,
      COUNT(*) AS n, COUNT(loaded_folder) AS loaded, ${this.version >= 5 ? "COUNT(agent)" : "0"} AS agents,
      MIN(at) AS first_at, MAX(at) AS last_at FROM hint_decision WHERE ${where}
      GROUP BY action, outcome, why, origin`).iterate(...args);
    const actions = new Map<string, number>();
    const loaded = new Map<string, number>();
    const outcomes = new Map<string, number>();
    const reasons = new Map<string, number>();
    const triggers = new Map<string, number>();
    const add = (counts: Map<string, number>, key: string, n: number) => counts.set(key, (counts.get(key) ?? 0) + n);
    const sorted = (counts: Map<string, number>) => Object.fromEntries([...counts].sort((a, b) => b[1] - a[1]));
    let first = Infinity;
    let last = -Infinity;
    for (const row of rows) {
      const n = Number(row.n);
      if (row.action === "skipped") { stats.skipped += n; continue; }
      stats.decisions += n;
      stats.with_agent += Number(row.agents);
      first = Math.min(first, Number(row.first_at));
      last = Math.max(last, Number(row.last_at));
      add(actions, String(row.action), n);
      if (row.loaded) add(loaded, String(row.action), Number(row.loaded));
      add(outcomes, String(row.outcome ?? "none"), n);
      add(reasons, String(row.why ?? "none"), n);
      if (this.version >= 6) add(triggers, String(row.origin ?? "none"), n);
    }
    return {
      ...stats, observed_ms: stats.decisions ? last - first : 0, actions: sorted(actions), loads_by_action: sorted(loaded),
      outcomes: sorted(outcomes), why: sorted(reasons), triggers: sorted(triggers),
    };
  }

  /**
   * Skills by how often they were loaded, most first, within the window. `host` limits it to one kind of harness; `harness` to one
   * enrolled harness (none on a schema-1 file, which never recorded it).
   */
  summary(options: { sinceMs: number; host?: string; harness?: string; agent?: string; limit: number }): UsageRow[] {
    if (options.harness !== undefined && this.version < 2) return [];
    const clauses = ["at >= ?"];
    const values: Array<string | number> = [options.sinceMs];
    if (options.host) { clauses.push("host = ?"); values.push(options.host); }
    if (options.harness !== undefined) { clauses.push("harness = ?"); values.push(options.harness); }
    if (options.agent !== undefined) { clauses.push("agent = ?"); values.push(options.agent); }
    const where = `WHERE ${clauses.join(" AND ")}`;
    const args = [...values, options.limit];
    return this.db.prepare(`SELECT folder, SUM(op = 'load') AS loads, SUM(op = 'describe') AS describes, SUM(op = 'read_resource') AS reads, MAX(at) AS last_at
      FROM skill_use ${where} GROUP BY folder ORDER BY loads DESC, last_at DESC, folder LIMIT ?`).all(...args) as unknown as UsageRow[];
  }

  /** Each skill's decayed score of successful loads, for one harness or (without `harness`) all of them. None on a schema-1 file, which never recorded the harness. */
  async skillScores(options: { nowMs: number; harness?: string }): Promise<Map<string, number>> {
    if (this.version < 2) return new Map();
    this.agentColumn ??= hasColumn(this.db, "skill_use", "agent");
    return skillScores(this.db, { ...options, agentColumn: this.agentColumn });
  }

  freshSkills(options: { nowMs: number; harness: string; limit: number }): string[] {
    return this.version < 4 ? [] : freshSkills(this.db, options);
  }

  count(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM skill_use").get() as { n: number }).n;
  }

  private usageTables(): string[] {
    const tables = ["skill_use"];
    if (this.version >= 3) tables.push("hint_decision");
    if (this.version >= 4) tables.push("skill_change");
    if (this.version >= 7) tables.push("skill_activation");
    if (this.version >= 8) tables.push("run_finished");
    if (hasDecisions(this.db)) tables.push("decision_measurement");
    return tables;
  }

  clearCount(): number {
    const counts = this.usageTables().map(table => `(SELECT COUNT(*) FROM ${table})`);
    return Number(this.db.prepare(`SELECT ${counts.join(" + ")} AS n`).get()!.n);
  }

  clear(): number {
    this.db.exec("BEGIN IMMEDIATE");
    let forgotten = 0;
    try {
      for (const table of this.usageTables()) forgotten += Number(this.db.prepare(`DELETE FROM ${table}`).run().changes);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    return forgotten;
  }

  /**
   * One BOUNDED step of housekeeping: rows past retention go first, then the oldest rows beyond the row cap, at most `batch`
   * rows per call. The work is synchronous, so it is done in small steps with the event loop free in between (see
   * usageRecorder), never all at once on open: a big table would otherwise stall every request.
   */
  maintain(options: { now?: number; batch?: number } = {}): { deleted: number; more: boolean } {
    const batch = options.batch ?? maintenanceBatch;
    const now = options.now ?? Date.now();
    let expired = Number(this.db.prepare("DELETE FROM skill_use WHERE rowid IN (SELECT rowid FROM skill_use WHERE at < ? LIMIT ?)").run(now - retentionMs, batch).changes)
      + (this.version >= 3 ? Number(this.db.prepare("DELETE FROM hint_decision WHERE id IN (SELECT id FROM hint_decision WHERE at < ? LIMIT ?)").run(now - retentionMs, batch).changes) : 0)
      + (this.version >= 4 ? Number(this.db.prepare("DELETE FROM skill_change WHERE id IN (SELECT id FROM skill_change WHERE at < ? LIMIT ?)").run(now - retentionMs, batch).changes) : 0)
      + (this.version >= 7 ? Number(this.db.prepare("DELETE FROM skill_activation WHERE id IN (SELECT id FROM skill_activation WHERE at < ? LIMIT ?)").run(now - retentionMs, batch).changes) : 0)
      + (this.version >= 8 ? Number(this.db.prepare("DELETE FROM run_finished WHERE id IN (SELECT id FROM run_finished WHERE at < ? LIMIT ?)").run(now - retentionMs, batch).changes) : 0);
    if (hasDecisions(this.db)) {
      const removed = this.db.prepare("DELETE FROM decision_measurement WHERE rowid IN (SELECT rowid FROM decision_measurement WHERE at < ? LIMIT ?)").run(now - retentionMs, batch);
      expired += Number(removed.changes);
    }
    if (expired >= batch) return { deleted: expired, more: true };
    const over = this.count() - maxRows;
    if (over <= 0) return { deleted: expired, more: false };
    const trimmed = Math.min(over, batch);
    this.db.prepare("DELETE FROM skill_use WHERE rowid IN (SELECT rowid FROM skill_use ORDER BY at LIMIT ?)").run(trimmed);
    return { deleted: expired + trimmed, more: over > trimmed };
  }

  close(): void {
    try {
      this.db.close();
    } catch {
      /* already closed */
    }
  }
}

/** How long the daemon waits for a lock on the usage file: writes are synchronous, so this is the most a request can be delayed. */
const daemonBusyMs = 50;

/**
 * What the daemon holds: opened on the first use, and a failure to open or write is swallowed: counting must never be
 * the reason a skill cannot be loaded, nor a reason it is slow (a locked file costs a request at most `daemonBusyMs`). After a
 * failure it tries again after `retryAfterMs`.
 */
export function usageRecorder(gatewayDir: string, retryAfterMs = 60_000, maintenance = { stepDelayMs: 25, everyMs: 10 * 60_000, batch: maintenanceBatch }, clock: () => number = Date.now) {
  const snapshots = new RankSnapshots(clock);
  let store: UsageStore | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let failedAt = 0;
  let opening: Promise<void> | null = null;
  // Uses that arrive while the store is still opening wait here (the first use after a start must not be lost).
  const waiting: Array<{ decision: DecisionInference; origin: DecisionOrigin; at: number } | { use: Use; at: number } | { hint: HintDecision; at: number } | { change: SkillChangeReport; at: number } | { receipt: Activation; at: number; pairedUse?: Use } | { finish: RunFinished; at: number }> = [];
  const maxWaiting = 200;
  const stop = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const fail = () => {
    stop();
    store?.close();
    store = null;
    failedAt = Date.now();
    waiting.length = 0;
  };
  // Housekeeping is a series of small steps on timers, so the event loop is free between them, and it recurs for as long
  // as the daemon runs: retention and the row cap hold in a long-lived process, not only at the moment of opening.
  const schedule = (delayMs: number) => {
    stop();
    timer = setTimeout(() => {
      timer = null;
      if (!store) return;
      try {
        schedule(store.maintain({ batch: maintenance.batch }).more ? maintenance.stepDelayMs : maintenance.everyMs);
      } catch {
        fail();
      }
    }, delayMs);
    timer.unref?.();
  };
  const ensure = () => {
    if (store || opening || Date.now() - failedAt < retryAfterMs) return;
    opening = UsageStore.openWritable(gatewayDir, daemonBusyMs).then((opened) => {
      store = opened;
      try {
        for (const entry of waiting.splice(0)) {
          if ("decision" in entry) opened.measureDecision(entry.decision,entry.origin,entry.at);
          else if ("use" in entry) opened.record(entry.use, entry.at);
          else if ("hint" in entry) opened.recordHint(entry.hint, entry.at);
          else if ("receipt" in entry) opened.recordActivation(entry.receipt, entry.at, entry.pairedUse);
          else if ("finish" in entry) opened.recordRunFinished(entry.finish, entry.at);
          else opened.recordSkillChange(entry.change, entry.at);
        }
        schedule(maintenance.stepDelayMs);
      } catch {
        fail();
      }
    }, fail).finally(() => { opening = null; });
  };
  return {
    /** Fire and forget: the first call opens the store, later calls write. */
    record(use: Use): void {
      ensure();
      if (!store) {
        if (opening) { waiting.push({ use, at: Date.now() }); if (waiting.length > maxWaiting) waiting.shift(); }
        return;
      }
      try {
        store.record(use);
      } catch {
        fail();
      }
    },
    /**
     * What `harness` is shown: its ranking as of when its session began, held for `snapshotTtlMs`. `renew` starts a new one. Waits
     * for a store that is still opening, so the first listing after a start is ranked too; empty if the store cannot be opened.
     */
    async rank(harness: string, options: { renew?: boolean } = {}): Promise<RankSnapshot> {
      ensure();
      await opening;
      if (!store) return noRanking;
      try {
        return await snapshots.get(harness, store, options.renew);
      } catch {
        fail();
        return noRanking;
      }
    },
    measureDecision(decision:DecisionInference, origin:DecisionOrigin): void {
      ensure();
      if(store)store.measureDecision(decision,origin,Date.now());
      else if(opening && waiting.length<maxWaiting)waiting.push({decision,origin,at:Date.now()});
    },
    recordHint(hint: HintDecision): void {
      ensure();
      if (!store) {
        if (opening) { waiting.push({ hint, at: Date.now() }); if (waiting.length > maxWaiting) waiting.shift(); }
        return;
      }
      try {
        store.recordHint(hint);
      } catch {
        fail();
      }
    },
    recordActivation(receipt: Activation, use?: Use): void {
      ensure();
      if (!store) {
        if (opening) { waiting.push({ receipt, pairedUse: use, at: Date.now() }); if (waiting.length > maxWaiting) waiting.shift(); }
        return;
      }
      try {
        store.recordActivation(receipt, Date.now(), use);
      } catch {
        fail();
      }
    },
    recordRunFinished(finish: RunFinished): void {
      ensure();
      if (!store) {
        if (opening) { waiting.push({ finish, at: Date.now() }); if (waiting.length > maxWaiting) waiting.shift(); }
        return;
      }
      try {
        store.recordRunFinished(finish);
      } catch {
        fail();
      }
    },
    recordSkillChange(change: SkillChangeReport): void {
      ensure();
      if (!store) {
        if (opening) { waiting.push({ change, at: Date.now() }); if (waiting.length > maxWaiting) waiting.shift(); }
        return;
      }
      try {
        store.recordSkillChange(change);
      } catch {
        fail();
      }
    },
    /** Waits for a store that is still opening (so what was queued is written), then closes it. */
    async close(): Promise<void> {
      await opening;
      stop();
      store?.close();
      store = null;
    },
  };
}
