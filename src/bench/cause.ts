import type { MissCause } from "./types.js";

export type CauseInput = { target: string | null; loaded: string[]; calls: string[]; outputs: string[]; listsSkills: boolean; mcpServers: string[] };

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const mentions = (outputs: string[], name: string): boolean => {
  const pattern = new RegExp(`(?<![A-Za-z0-9_-])${escape(name)}(?![A-Za-z0-9_-])`);
  return outputs.some((output) => pattern.test(output));
};

/**
 * Why a trial on a task with a target did not load the target, from the transcript alone and by the same rules for every arm. Null when the task
 * has no target or the target was loaded. A load of another skill is wrong_load. Otherwise the target is surfaced when an arm lists its skills in
 * the agent's context or a tool result names it, and that is surfaced_not_loaded. Otherwise a call to the arm's skill server means the lookup ran
 * and never showed it (not_surfaced), and no such call means the agent never looked (no_search).
 */
export function missCause({ target, loaded, calls, outputs, listsSkills, mcpServers }: CauseInput): MissCause | null {
  if (target === null || loaded.includes(target)) return null;
  if (loaded.length > 0) return "wrong_load";
  if (listsSkills || mentions(outputs, target)) return "surfaced_not_loaded";
  const looked = calls.some((call) => mcpServers.some((server) => call.startsWith(`mcp__${server}__`)));
  return looked ? "not_surfaced" : "no_search";
}
