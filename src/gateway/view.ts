import { createHash } from "node:crypto";
import type { Allow, VaultSkill } from "../vault/skills.js";
import { nothing } from "./scope.js";

/**
 * What one agent of a harness can see, as that harness decides it: OpenClaw gives each agent its own skill list, and hides skills a
 * person must start by name. The harness sends it with each call under `_meta`. It can only take skills away from what the scope
 * allows, never add any, so the harness needs no more trust to send it than it already has.
 */
export const viewKey = "theangryskills/view";
export type View = { only: ReadonlySet<string> | null; identities: ReadonlyMap<string, string> | null; except: ReadonlySet<string>; modelInvocable: boolean; userInvocable: boolean };

const maxNames = 4000;
const names = (value: unknown): Set<string> | null =>
  Array.isArray(value) && value.length <= maxNames && value.every((item) => typeof item === "string") ? new Set(value as string[]) : null;

/** The view a request carries, null when it carries none, or "invalid" for one that cannot be read. */
export function parseView(params: unknown): View | null | "invalid" {
  const meta = params && typeof params === "object" && !Array.isArray(params) ? (params as { _meta?: unknown })._meta : undefined;
  const raw = meta && typeof meta === "object" && !Array.isArray(meta) ? (meta as Record<string, unknown>)[viewKey] : undefined;
  if (raw === undefined) return null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "invalid";
  const row = raw as { only?: unknown; except?: unknown; model_invocable?: unknown; user_invocable?: unknown };
  let identities: Map<string, string> | null = null;
  let only = row.only === undefined ? null : names(row.only);
  if (Array.isArray(row.only) && row.only.length > 0 && Array.isArray(row.only[0])) {
    if (row.only.length > maxNames || row.model_invocable !== true) return "invalid";
    identities = new Map();
    for (const pair of row.only) {
      if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== "string" || !pair[0]
        || typeof pair[1] !== "string" || !/^[a-f0-9]{64}$/.test(pair[1]) || identities.has(pair[0])) return "invalid";
      identities.set(pair[0], pair[1]);
    }
    only = new Set(identities.keys());
  }
  const except = row.except === undefined ? new Set<string>() : names(row.except);
  if ((row.only !== undefined && !only) || !except || (row.model_invocable !== undefined && typeof row.model_invocable !== "boolean")) return "invalid";
  if (row.user_invocable !== undefined && typeof row.user_invocable !== "boolean") return "invalid";
  if (identities && [...identities.keys()].some(name => except.has(name))) return "invalid";
  return { only, identities, except, modelInvocable: row.model_invocable === true, userInvocable: row.user_invocable === true };
}

const agentPattern = /^[a-z0-9_-]{1,64}$/;

/** The agent a view belongs to, when the harness names one (OpenClaw does); null otherwise. A client-supplied filter, not an authenticated principal. */
export function agentOf(params: unknown): string | null {
  const meta = params && typeof params === "object" && !Array.isArray(params) ? (params as { _meta?: unknown })._meta : undefined;
  const raw = meta && typeof meta === "object" && !Array.isArray(meta) ? (meta as Record<string, unknown>)[viewKey] : undefined;
  const agent = raw && typeof raw === "object" ? (raw as { agent?: unknown }).agent : undefined;
  return typeof agent === "string" && agentPattern.test(agent) ? agent : null;
}

/** The scope's allow narrowed by the view. A skill is named by its own name, as the harness knows it, or by its folder. */
export function narrow(allow: Allow, view: View | null | "invalid"): Allow {
  if (view === null) return allow;
  if (view === "invalid") return nothing; // a restriction that cannot be read never widens to everything
  const named = (set: ReadonlySet<string>, skill: VaultSkill) => set.has(skill.name) || set.has(skill.folder);
  return (skill) => allow(skill)
    && (!view.userInvocable || skill.userInvocable)
    && (!view.modelInvocable || skill.modelInvocable)
    && (view.identities ? view.identities.has(skill.name) && view.identities.get(skill.name) === createHash("sha256").update(skill.body).digest("hex")
      : view.only === null || named(view.only, skill))
    && !named(view.except, skill);
}

/** Restrict a Hermes hint to uniquely declared names; folder aliases never widen its only list. */
export function narrowHermesHint(allow: Allow, view: View | null | "invalid", skills: readonly VaultSkill[], scanComplete: boolean): Allow {
  const narrowed = narrow(allow, view);
  if (!view || view === "invalid" || view.only === null) return narrowed;
  if (!scanComplete) return nothing;
  const counts = new Map<string, number>();
  for (const skill of skills) counts.set(skill.name, (counts.get(skill.name) ?? 0) + 1);
  const only = view.only;
  return skill => narrowed(skill) && only.has(skill.name) && counts.get(skill.name) === 1;
}
