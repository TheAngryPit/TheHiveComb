import type { CallResult } from "./transcript.js";
import type { MissCause } from "./types.js";

export type CauseInput = { target: string | null; loaded: string[]; calls: string[]; results: CallResult[]; listsSkills: boolean; mcpServers: string[] };

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const mentions = (outputs: string[], name: string): boolean => {
  const pattern = new RegExp(`(?<![A-Za-z0-9_-])${escape(name)}(?![A-Za-z0-9_-])`);
  return outputs.some((output) => pattern.test(output));
};

const ownServerCall = (call: string, mcpServers: string[]) => mcpServers.some((server) => call.startsWith(`mcp__${server}__`));

/**
 * Why a trial on a task with a target did not load the target, from the transcript alone and by the same rules for every arm. Null when the task
 * has no target or the target was loaded. A load of another skill is wrong_load. Otherwise the target is surfaced only when the arm lists its
 * skills in the agent's context (the native arms) or something an own-server call returned names it: a Grep, Glob, shell or file read that
 * happens to show the name is the agent searching the machine, not the arm showing it. Surfaced and never loaded is surfaced_not_loaded.
 * Otherwise a call to the arm's skill server means the lookup ran and never showed it (not_surfaced), and no such call means the agent never
 * looked (no_search).
 */
export function missCause({ target, loaded, calls, results, listsSkills, mcpServers }: CauseInput): MissCause | null {
  if (target === null || loaded.includes(target)) return null;
  if (loaded.length > 0) return "wrong_load";
  const shown = results.filter((result) => ownServerCall(result.call, mcpServers)).map((result) => result.output);
  if (listsSkills || mentions(shown, target)) return "surfaced_not_loaded";
  return calls.some((call) => ownServerCall(call, mcpServers)) ? "not_surfaced" : "no_search";
}
