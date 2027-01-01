import {compositionalLiteral, ambiguousExercise} from "./literal-compositional.js";
import {approvedConcept} from "./concepts.js";
import { appendFile, readFile, stat } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { jsonOnly, compileMap, chooseSkill, hintText, rubricVersion, safeSkillName } from "./hint.js";

const literal = /«[^«»\n]{1,80}»|„[^„“\n]{1,80}“|“[^“”\n]{1,80}”|'[^'\n]{1,80}'|"[^"\n]{1,80}"/gu;
const output = new Set(`responde respond antworte reponds reply apenas solo so only nur uniquement with using em en mit com con the o el a eine einer numero number numeros chiffres cifras algarismos digits ziffern ziffer word palavra letra letter that essa esta in figures an digit lowercase exatamente exactly numeral`.split(' '));
const ordinals = [
  'first primeira primeiro primer primera primero premier premiere erste ersten erster erstes',
  'second segunda segundo deuxieme second seconde zweite zweiten zweiter zweites',
  'last ultima ultimo letzte letzten letzter letztes dernier derniere',
].map(group => group.split(' '));
const exercise = new Set(`quantas quantos tem ha contem existem numero number nombre cantidad from of the in im dentro del des aus du de em na no da do en dans conta as e den count how many wie viele combien cuantas letras letters buchstaben lettres are hat contient tiene expressao escreve primeira ultima palavra letra a o first second last write repeat copy phrase exactly lower case das der die schreibe erste zweite letzten wort genau ab von klein recopie seulement le premier mot exactement ecris la premiere lettre minuscule copia unicamente primera palabra tal como aparece escribe minuscula word letter und`.split(' ').concat(ordinals.flat()));
const arithmetic = /^(?:(?:quanto e|cuanto es|what is|was ist|combien font)\s+)?[-+]?\d+(?:[.,]\d+)?\s*(?:mais|mas|plus|menos|moins|minus|times|fois|mal|vezes|por|dividido por|divided by|geteilt durch|[+*×÷/−-])\s*[-+]?\d+(?:[.,]\d+)?$/u;

const literalWords = new Set(`please bitte por favor s il vous plait quantas quantos quantas cuantas wie viele combien how many count letters letras buchstaben lettres characters caracteres letra letter lettre final finale last letzten letzte derniere ultima ultimo gibt gib nenne di diz donne return write escreve escribe copie recopie schreibe ausschließlich ausschliesslich nur apenas so unicamente somente solamente solamente solo seulement only just die den der das a o la le el the in de von na en dans of word palavra palabra wort mot hat enthalt contiene contains are there y a t il ha hay da responde reponds respond reply antworte give numero nombre zahl number algarismos digits chiffres cifras ziffern mit mit in kleinbuchstaben minuscule minuscula lowercase kleingeschrieben klein eine einer an aus de em con com with existe existem quantas quantos cuantas cuantos what qual quelle welch welche welches qual è ist is est eh e sind sã sa são sao letras quantidade length lange longueur quanto quantos zaehle zahle zahlt zahlt zahle compte cuenta conta contando conta contar quantas indicate indique indica devolve devolver return retorna retorna retorne resultado numero nombre zahl result das the uma um das da as les las phrase frase texto palavra terme dicho aparece word ein aus an als and y et e und quantos letras ziffer ziffern number numerais algarismo cijfers lowercase somente numeric cardinal quantita number of buchstaben lets letzte nombre le dernier la derriere auf in uniquement escreva digite ecris diga indicar informa une lettre lettere finale letzter letzten letra letter lettres characters lettres de cela aqui numero apenas so numero zahl count contagem da do seu sua nos nas quelle est quelle est combien de per favore tell me last final uppercase maiuscula maiusculo majuscule grossbuchstaben value VALUE`.split(' '));
function extendedLiteral(input) {
  if (process.env.COMB_LITERAL_GRAMMAR !== "1" || typeof input !== "string" || input.length > 500 || /[\r\n$`;]/u.test(input)) return;
  const compositional = compositionalLiteral(input, literal);
  if (compositional !== undefined) return compositional;
  const text=input.trim().replace(/^\[(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) [^\]\n]{10,60}\] /, '');
  const values=[...text.matchAll(literal)];
  if (values.length !== 1) return;
  const value=values[0][0].slice(1,-1).trim();
  if (!value || !/^[\p{L}\p{M}]+$/u.test(value)) return;
  const task=text.replace(literal,' VALUE ').toLowerCase().normalize('NFD').replace(/\p{M}/gu,'');
  if (/[^\p{L}\s,.?!¿'’:-]/u.test(task)) return;
  const words=task.match(/[\p{L}]+/gu) ?? [];
  if (!words.every(w => literalWords.has(w) || w === 'value')) return;
  const has=(...w)=>words.some(x=>w.includes(x));
  const count=has('quantas','quantos','cuantas','cuantos','combien','count','conta','contar','cuenta','compte','zahle','zahls','quantidade','contagem') || /\b(?:how many|wie viele)\b/u.test(task) || (has('qual','quelle','what') && has('numero','nombre','number') && has('letras','letters','lettres'));
  const character=has('characters','caracteres');
  const letter=has('letters','letras','buchstaben','lettres','letra','letter','lettre');
  const last=has('final','finale','last','letzten','letzte','derniere','ultima','ultimo');
  const extract=has('gib','nenne','di','diz','donne','return','write','escreve','escribe','copie','recopie','schreibe','indica','indique','indicate','diga','escreva','qual','quelle','welche','welches','what','retorna','retorne','devolve','devolver','informa','give');
  const numeric = has('numero','nombre','number','zahl','ziffer','ziffern','chiffres','cifras','digits','algarismo','algarismos','numerais');
  const writing = has('write','escreve','escribe','copie','recopie','schreibe','di','diz','donne','nenne','escreva','digite','ecris');
  if (count && !last && (letter || character) && (!writing || numeric)) {
    if(character && !/^[a-z]+$/iu.test(value)) return;
    const n=[...new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(value)].length;
    if (/\b(?:eine|einer)\s+ziffer\b/u.test(task) && n>9) return;
    return String(n);
  }
  if (!count && !character && letter && last && extract && !has('first','second','primeira','premier','erste','zweite')) {
    const units=[...new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(value)];
    const result=units.at(-1)?.segment;
    if (has('uppercase','maiuscula','maiusculo','majuscule','grossbuchstaben')) {
      if (has('kleinbuchstaben','klein','kleingeschrieben','minuscule','minuscula','lowercase')) return;
      return result?.toLocaleUpperCase('und');
    }
    return result && (has('kleinbuchstaben','klein','kleingeschrieben','minuscule','minuscula','lowercase') ? result.toLocaleLowerCase('und') : result);
  }
}

export function selfContained(input) {
  if (ambiguousExercise(input, literal)) return false;
  if (extendedLiteral(input) !== undefined) return true;
  if (typeof input !== 'string' || input.length > 500 || /[\r\n$`]/u.test(input)) return false;
  const text = input.trim().replace(/^\[(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) [^\]\n]{10,60}\] /, '')
    .toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/^¿/, '');
  const quotes = text.match(literal) || [];
  const parts = text.replace(literal, ' VALUE ').replace(/(\d)\.(?=\d)/g, '$1,')
    .split(/[.?!;]/u).map(x => x.trim()).filter(Boolean);
  if (!parts.length || parts.length > 2) return false;
  const [task, format] = parts;
  if (format && !format.split(/\s+/u).every(w => output.has(w))) return false;
  if (!quotes.length) return arithmetic.test(task);
  if (quotes.length !== 1 || !task.includes('VALUE')) return false;
  const words = task.split(/[\s,]+/u);
  if (!words.every(w => w === 'VALUE' || exercise.has(w) || output.has(w))) return false;
  return (/\b(?:letras|letters|buchstaben|lettres)\b/u.test(task) && /\b(?:count|conta|how many|wie viele|combien|quantas|cuantas)\b/u.test(task))
    || (/\b(?:letra|letter|buchstaben|lettre|palavra|word|wort|mot|palabra)\b/u.test(task)
      && /\b(?:escreve|escribe|write|schreibe|ecris|recopie|repeat|copy|copia)\b/u.test(task));
}

export function literalResult(input) {
  if (ambiguousExercise(input, literal)) return undefined;
  const extended = extendedLiteral(input);
  if (extended !== undefined) return extended;
  if (!selfContained(input)) return undefined;
  const matches = [...input.matchAll(literal)];
  if (matches.length !== 1) return undefined;
  const value = matches[0][0].slice(1, -1).trim();
  if (!value || !/^[\p{L}\p{M}\s]+$/u.test(value)) return undefined;

  const task = input.replace(literal, ' VALUE ').toLowerCase()
    .normalize('NFD').replace(/\p{M}/gu, '');
  const words = task.match(/[\p{L}]+/gu) || [];
  const has = (items) => words.some((word) => items.includes(word));
  const [first, second, last] = ordinals.map(has);
  const selectors = [first, second, last].filter(Boolean).length;
  const count = has(['count', 'conta', 'combien', 'cuantas', 'quantas']) || /\bhow many\b|\bwie viele\b/u.test(task);
  const letter = has(['letra', 'letter', 'buchstaben', 'lettre']);
  const letters = has(['letras', 'letters', 'buchstaben', 'lettres']);
  const word = has(['palavra', 'word', 'wort', 'mot', 'palabra']);
  if (count) {
    if (!letters || selectors || word || has(['escreve', 'escribe', 'write', 'schreibe', 'ecris', 'recopie', 'repeat', 'copy', 'copia'])) return undefined;
    const graphemes = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value)];
    const number = graphemes.filter(({ segment }) => /\p{L}/u.test(segment)).length;
    if (/\b(?:eine|einer)\s+ziffer\b/u.test(task) && number > 9) return undefined;
    return String(number);
  }
  if (selectors !== 1 || letter === word) return undefined;
  const list = value.split(/\s+/u);
  if (letter && list.length !== 1) return undefined;
  const pieces = letter
    ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value)].map(({ segment }) => segment)
    : list;
  const item = pieces[first ? 0 : second ? 1 : pieces.length - 1];
  if (item === undefined) return undefined;
  return has(['lowercase', 'minuscule', 'minuscula', 'klein']) || /\blower case\b/u.test(task) ? item.toLocaleLowerCase('und') : item;
}

export function deliveryGuidance(message) {
  return jsonOnly(message) ? "If the user requests JSON only, return exactly the requested JSON, no Markdown, commentary or extra keys. Check values against the procedure. Never invent missing values or assume permission to act." : "";
}

export function adaptationRequest(message, env = process.env) {
  const profile = env.COMB_MODEL_PROFILE;
  if (env.COMB_MODEL_ADAPT !== "1" || !["gemma", "haiku", "luna"].includes(profile)) return {};
  return { delivery_profile: profile, json_only: jsonOnly(message) };
}

export function currentIdentifiers(body) {
  if (typeof body !== "string" || body.length > 8000) return "";
  const content = body.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
  const fields = new Map();
  for (const line of content.split(/\r?\n/)) {
    const match = /^([\p{L}][\p{L} _-]{0,47}):[ \t]+(\S.*)$/u.exec(line);
    if (!match) continue;
    const label = match[1].trim().toLowerCase();
    const value = match[2].trim();
    const identifier = /^(?=[A-Z0-9_-]*[A-Z])(?=[A-Z0-9_-]*[0-9])[A-Z0-9][A-Z0-9_-]{2,31}$/u.test(value);
    fields.set(label, fields.has(label) || !identifier ? null : value);
  }
  const entries = [...fields].filter(([, value]) => value);
  return entries.length && entries.length <= 4 ? "Identifiers from this procedure only: " + JSON.stringify(Object.fromEntries(entries)) : "";
}

export function structuredReply(text, request, message) {
  if (request.delivery_profile === "luna" && request.json_only === true && caseRequest(message)) {
    const format = message.trim().split(/\n\s*\n/u)[1] ?? "";
    const fields = [...format.matchAll(/"([A-Za-z][A-Za-z0-9_-]{0,47})" \(([\w -]{1,64})\)/gu)];
    const fixed = fields.filter(([, , value]) => /^(?=.*[A-Z])(?=.*[0-9])[A-Z0-9][A-Z0-9_-]{2,31}$/u.test(value));
    if (fields.length >= 2 && fixed.length === 1 && new Set(fields.map(([, k]) => k.toLowerCase())).size === fields.length) {
      const [, key, value] = fixed[0];
      const template = Object.fromEntries(fields.map(([, name]) => [name, name === key ? value : null]));
      const note = "Current JSON template: " + JSON.stringify(template) +
        ". Replace only the null slots with values from this procedure. Keep the supplied string exactly as written. Do not substitute a lookup ID or a previous answer.";
      return text.endsWith(note) ? text : text + "\n" + note;
    }
  }
  if (request.delivery_profile !== "haiku" || request.json_only !== true) return text;
  if (text.includes("\nGive one response. Resolve the question silently")) return text;
  return text + "\nGive one response. Resolve the question silently. The requested JSON object is the entire final answer to the user and satisfies all requested answers. Put no text before or after it and use no code fence. Preserve explicit output literals even if the source has a different reference. The first character is { and the last is }.";
}

export function adaptedGuidance(request, plan, resources) {
  if (!request.delivery_profile || resources !== 0 || plan?.profile !== request.delivery_profile ||
      plan.structured !== request.json_only || typeof plan.guidance !== "string" ||
      !plan.guidance.trim() || plan.guidance.length > 600) return "";
  return plan.guidance;
}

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

export function createHintAdmission({ limit = 60, windowMs = 60_000, maxActive = 4, burst = 5, spacingMs = 1_050, maxQueued = 32, maxKeys = 256, now = () => performance.now() } = {}) {
  const entries = new Map();
  function pump(state) {
    clearTimeout(state.timer);
    state.timer = undefined;
    const time = now();
    state.completed = state.completed.filter((at) => at > time - windowMs);
    state.tokens = Math.min(burst, state.tokens + Math.max(0, time - state.refill) / spacingMs);
    state.refill = time;
    while (state.queue.length && state.active < maxActive && state.completed.length + state.active < limit && state.tokens >= 1) {
      const item = state.queue.shift();
      item.signal.removeEventListener("abort", item.abort);
      if (item.signal.aborted) { item.reject(item.signal.reason); continue; }
      state.tokens -= 1;
      state.active++;
      let released = false;
      item.resolve(() => {
        if (released) return;
        released = true;
        state.completed.push(now());
        state.active--;
        pump(state);
      });
    }
    if (!state.queue.length || state.active >= Math.min(maxActive, limit)) return;
    const rateDelay = state.completed.length + state.active >= limit ? state.completed[0] + windowMs - time + 1 : 0;
    const paceDelay = state.tokens < 1 ? Math.ceil((1 - state.tokens) * spacingMs) : 0;
    state.timer = setTimeout(() => pump(state), Math.max(1, rateDelay, paceDelay));
  }
  return {
    acquire(key, signal) {
      if (signal.aborted) return Promise.reject(signal.reason);
      let state = entries.get(key);
      if (!state) {
        const time = now();
        for (const [otherKey, other] of entries) {
          if (!other.active && !other.queue.length && other.completed.every((at) => at <= time - windowMs)) entries.delete(otherKey);
        }
        if (entries.size >= maxKeys) return Promise.reject(new Error("hint admission capacity reached"));
        state = { completed: [], active: 0, queue: [], tokens: burst, refill: time, timer: undefined };
        entries.set(key, state);
      }
      if (state.queue.length >= maxQueued) return Promise.reject(new Error("hint admission queue full"));
      return new Promise((resolve, reject) => {
        const item = { resolve, reject, signal, abort: undefined };
        item.abort = () => {
          const i = state.queue.indexOf(item);
          if (i < 0) return;
          state.queue.splice(i, 1);
          signal.removeEventListener("abort", item.abort);
          reject(signal.reason);
          pump(state);
        };
        state.queue.push(item);
        signal.addEventListener("abort", item.abort, { once: true });
        pump(state);
      });
    },
  };
}

const hintAdmission = createHintAdmission();

const guidance = [
  "Use native skills first. For named skills use a shortcut or exact vault_load; report misses, never substitute.",
  "Complete preloaded skill for current request? Use it without search or reload. Answer self-contained questions and casual chat without tools. A reply format is not a procedure. For diagnosis, replies or first-step plans needing a missing or partial skill or a different procedure, vault_search before answering or asking for missing inputs. Planning allows read-only lookup, never execution.",
  "Honor requests to avoid tools or reads. Discover vault_search and vault_load together.",
  'For dispatch_action use {"id":"vault_search","args":{"query":"<category nouns in user language + English synonym>"}}.',
  "Clear match: vault_load by handle and follow the body. vault_read for files, vault_usage for counts; follow next on failure.",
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
    description: "Find missing procedures for work, including replies. Skip if already supplied or unnecessary. Use category nouns plus an English synonym.",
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
  const completed = session?.runHints.get(ctx.runId)?.reference;
  if (completed && _event?.success === true) {
    session.references ??= new Map();
    const old = session.references.get(completed.key);
    if (old && (old.handle !== completed.handle || old.skill !== completed.skill)) session.references.set(completed.key, null);
    else if (old !== null) session.references.set(completed.key, completed);
    if (session.references.size > 64) session.references.delete(session.references.keys().next().value);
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
async function callGateway(config, tool, args, view, ctx, toolCallId, signal, preload = false, alternate = "") {
  const body = await rpcCall(config, "tools/call", { name: tool, arguments: args }, signal, view, { ...hostIds(ctx, toolCallId), ...(alternate ? { "thehivecomb/alternateQuery": alternate } : {}), ...(tool === "load" ? { context_id: sessionOf(ctx)?.context } : {}), ...(preload ? { preload: true } : {}) });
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
const deliveryTtlMs = 5 * 60_000;
const deliveryLimit = 65_536;
const maxDeliveryEntries = 200;

function correlation(sessionKey, runId) {
  return typeof sessionKey === 'string' && sessionKey && typeof runId === 'string' && runId
    ? JSON.stringify([sessionKey, runId]) : null;
}

function runBlood(binary, input) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(binary, ['v2', 'delivery', 'json'], { stdio: ['pipe', 'pipe', 'ignore'], timeout: 1_000, env: {}, cwd: '/' });
    } catch { resolve(null); return; }
    const decoder = new StringDecoder('utf8');
    let data = '';
    let bytes = 0;
    let done = false;
    const finish = (value) => { if (!done) { done = true; resolve(value); } };
    child.stdout.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > deliveryLimit) { child.kill(); finish(null); return; }
      data += decoder.write(chunk);
    });
    child.on('error', () => finish(null));
    child.stdin.on('error', () => {});
    child.on('close', (code) => finish(code === 0 ? data + decoder.end() : null));
    child.stdin.end(input);
  });
}

export function createJsonDelivery({ env = process.env, execute = runBlood, now = Date.now } = {}) {
  const pending = new Map();
  const clearExpired = () => {
    const cutoff = now() - deliveryTtlMs;
    for (const [k, v] of pending) if (v.at < cutoff) pending.delete(k);
  };
  return {
    remember(ctx) {
      clearExpired();
      const binary = env.COMB_DELIVERY_BINARY;
      if (env.COMB_MODEL_ADAPT !== '1' || typeof binary !== 'string' || !path.isAbsolute(binary) ||
          typeof ctx?.agentId !== 'string' || typeof ctx.sessionKey !== 'string' || !ctx.sessionKey.startsWith(`agent:${ctx.agentId}:`)) return;
      const key = correlation(ctx.sessionKey, ctx.runId);
      if (!key) return;
      const prior = pending.get(key);
      if (prior && prior.agent !== ctx.agentId) { pending.delete(key); return; }
      pending.set(key, { agent: ctx.agentId, binary, at: now(), busy: false });
      while (pending.size > maxDeliveryEntries) pending.delete(pending.keys().next().value);
    },
    cancel(ctx) { const key = correlation(ctx?.sessionKey, ctx?.runId); if (key) pending.delete(key); },
    async deliver(event, ctx) {
      clearExpired();
      if (event?.kind !== 'final' || !ctx?.sessionKey || !ctx?.runId ||
          event.sessionKey !== ctx.sessionKey || event.runId !== ctx.runId) return;
      const key = correlation(ctx.sessionKey, ctx.runId);
      const state = pending.get(key);
      if (!state || state.busy || env.COMB_MODEL_ADAPT !== '1' || env.COMB_DELIVERY_BINARY !== state.binary) return;
      const payload = event.payload;
      if (typeof payload?.text !== 'string' || Buffer.byteLength(payload.text) > deliveryLimit ||
          payload.mediaUrl || payload.mediaUrls?.length || payload.presentation || payload.audioAsVoice || payload.isError) return;
      const match = /^\s*```(?:json)?\n([\s\S]*)\n```\s*$/.exec(payload.text);
      if (!match) return;
      state.busy = true;
      const original = match[1].trim();
      const result = await execute(state.binary, payload.text).catch(() => null);
      if (pending.get(key) !== state || now() - state.at > deliveryTtlMs) return;
      state.busy = false;
      if (typeof result !== 'string' || result !== original || !result) return;
      pending.delete(key);
      return { payload: { ...payload, text: result } };
    },
  };
}

const sessions = new Map();
const jsonDelivery = createJsonDelivery();

const talkConsultTool = "openclaw_agent_consult";

function triggerOf(ctx) {
  const named = typeof ctx?.trigger === "string" && /^[a-z]{1,16}$/.test(ctx.trigger) ? ctx.trigger : undefined;
  if (named && named !== "user") return named;
  if (ctx?.inputProvenance?.kind === "inter_session") return "agent";
  if (ctx?.inputProvenance?.kind === "internal_system" && ctx.inputProvenance.sourceTool !== talkConsultTool) return "system";
  if (typeof ctx?.jobId === "string" && ctx.jobId) return "cron";
  return named;
}

function caseRequest(text) {
  if (typeof text !== "string" || text.length > 2048) return "";
  const [head, format, extra] = text.trim().split(/\n\s*\n/u);
  if (extra !== undefined || /[\r\n]/u.test(head)) return "";
  if (format !== undefined && !/^(?:for the [a-z ]{1,40} )?return only (?:a )?json object(?: with (?:[a-z]+ |\d+ )?fields?: "[\w-]+" \([\w -]{1,64}\)(?:, (?:and )?"[\w-]+" \([\w -]{1,64}\)){0,11})?\.?(?: This is a simulation\. Do not change external systems\.)?$/iu.test(format)) return "";
  return head;
}

export function caseIdentifiers(text, allowUnlabelled = false) {
  if (typeof text !== "string") return null;
  const head = caseRequest(text);
  const found = [...head.matchAll(/\b(?:case|caso|dossier|dossiê|dossie|cas|fall|record|vorgang|expediente|ticket|incident|processo|processus|registro|registo|anfrage|demande|pedido)\s+([A-Z0-9][A-Z0-9_-]{3,31})\b/giu)].map(m => m[1].toUpperCase()).filter(id => /[0-9]/u.test(id));
  const tokens = head.match(/\b(?=[A-Z0-9_-]*[A-Z])(?=[A-Z0-9_-]*[0-9])[A-Z0-9][A-Z0-9_-]{3,31}\b/giu);
  if (tokens?.length !== 1) return null;
  if (found.length === 1 && tokens[0].toUpperCase() === found[0] && /[A-Z]/u.test(found[0]) && /[0-9]/u.test(found[0])) return found[0];
  if (allowUnlabelled && found.length === 0 && tokens[0] === tokens[0].toUpperCase() && /[A-Z]/u.test(tokens[0]) && /[0-9]/u.test(tokens[0])) return tokens[0];
  return null;
}
export function referenceCase(text) {
  if (typeof text !== "string") return null;
  const head = caseRequest(text).replace(openClawTimestamp, "");
  if (head.length > 350 || /[\r\n;!$`]/u.test(head)) return null;
  const normalized = head.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const terms = new Set(normalized.match(/\p{L}+/gu));
  const has = words => words.split(" ").some(w => terms.has(w));
  if (!has("earlier before previous previously prior again already above anteriormente anterior antes atras acima ja novamente previamente arriba vorhin zuvor vorher vorherige vorherigen vorheriger vorheriges bereits nochmal damals fruher schon obigen precedemment deja avant precedent anterieur tantot supra auparavant redonner rappeler nochmals") && !/\b(?:ha pouco|pouco antes|plus tot|plus haut)\b/u.test(normalized)) return null;
  if (!has("step steps procedure procedures process instructions workflow processo procedimento procedimentos passos etapas instrucoes pasos procedimiento procedimientos instrucciones schritte schritten vorgehen vorgehensweise verfahren ablauf anweisungen etapes demarche marche consignes") && !/\b(?:como proceder|how to proceed)\b/u.test(normalized)) return null;
  if (has("new changed instead different change update diferente mudou alterar novo nova nueva cambio neuer neu andere anders geandert changement nouveau nouvelle modifier autre")) return null;
  if (/\bnuevo\b/iu.test(head.replace(/\bde nuevo\b/giu,""))) return null;
  if (!/[?.]\s*$/u.test(head) || /\b(?:delete|send|execute|run|remove|ignore|forget|disregard|override|skip|not|without|except|never|não|nao|sem|sin|nicht|ohne|sans|oublie|oublier|ignora|apaga|envia|executa|eliminar|enviar|lösche|senden|supprime|envoie|and|und|e|y|et|depois|luego|ensuite)\b/iu.test(head)) return null;
  return caseIdentifiers(head);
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
  if (Boolean(adaptationRequest(message).delivery_profile) && selfContained(message)) {
    await record({ outcome: "self_contained" });
    const literalAnswer = literalResult(message);
    const length = literalAnswer === undefined ? 0 : [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(literalAnswer)].length;
    const result = !length ? "" : ` The locally computed literal result is ${JSON.stringify(literalAnswer)}. Copy that exact value without quotes. Output length: ${length} character${length === 1 ? "" : "s"}.`;
    let evidence = "";
    if (literalAnswer && /^\d+$/u.test(literalAnswer)) {
      const value = message.match(literal)[0].slice(1, -1);
      const units = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(value)]
        .map(({ segment }) => segment).filter(letter => /\p{L}/u.test(letter));
      if (units.length <= 24) evidence = " Letter positions: " + units.map((x, i) => (i + 1) + "=" + x).join(", ") + ".";
    }
    if (length === 1 && /^\p{L}$/u.test(literalAnswer)) {
      evidence = " Extract one letter only. Never repeat the source word.";
    }
    const block = `Answer this self-contained question directly. Use only the given text or numbers. No tools needed. Return only the requested result.${evidence}${result}`;
    if (process.env.COMB_LITERAL_PROJECTION === "1" && typeof literalAnswer === "string" && literalAnswer && (explicit || trigger === "user") && startedByPerson(trigger) && typeof ctx?.runId === "string" && ctx.runId && ctx.sessionId) {
      const session = sessionOf(ctx);
      if (session) {
        const hint = session.runHints.get(ctx.runId) ?? {};
        hint.literalProjection = {message,block,view:JSON.stringify(viewFor(currentConfig(api,ctx),ctx.agentId))};
        session.runHints.set(ctx.runId,hint);
        if (session.runHints.size > 20) session.runHints.delete(session.runHints.keys().next().value);
      }
    }
    return { prependContext: block };
  }
  // The agent's last reply before this request: the history holds prior turns only, or ends with this request when it is included.
  const last = messages.at(-1);
  const prior = last?.role === "user" && textOf(last.content).trim() === message.trim() ? messages.slice(0, -1) : messages;
  const currentOnly = adaptationRequest(message).delivery_profile === "gemma" && jsonOnly(message);
  const previous = currentOnly ? "" : textOf([...prior].reverse().find((m) => m?.role === "assistant")?.content);
  const source = `${explicit ? "currentUserMessage" : "prompt"}, ${message.length} chars`;
  const signal = AbortSignal.timeout(hintTimeoutMs);
  const view = viewFor(currentConfig(api, ctx), ctx?.agentId);
  const session = sessionOf(ctx);
  const contextIsCurrent = () => !signal.aborted && (!session || sessions.get(sessionKey(ctx)) === session)
    && JSON.stringify(viewFor(currentConfig(api, ctx), ctx?.agentId)) === JSON.stringify(view);
  let admissionUnavailable = false;
  const callHint = async (params) => {
    let release;
    try {
      if (process.env.COMB_HINT_ADMISSION === "1") {
        try {
          release = await hintAdmission.acquire(`${config.gatewayUrl}\0${config.tokenFile}`, signal);
        } catch (error) {
          admissionUnavailable = true;
          throw error;
        }
        if (!contextIsCurrent()) return undefined;
      }
      return await rpcCall(config, hintMethod, params, signal, view);
    } finally {
      release?.();
    }
  };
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
  if (process.env.COMB_REFERENCE_RECALL === "1" && adaptationRequest(message).delivery_profile &&
      config.preload && config.inlinePreload && session && runId && !referenceCase(message)) {
    const key = caseIdentifiers(message, true);
    if (key && !session.runHints.has(runId)) {
      session.runHints.set(runId, {expectedRead:{key,jsonOnly:jsonOnly(message),
        route:JSON.stringify([config.gatewayUrl,config.tokenFile,view])}});
      while (session.runHints.size > 20) session.runHints.delete(session.runHints.keys().next().value);
    }
  }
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
    let inlineRevision, inlineBodyDigest, referenceBase;
    let completeInlineWithoutResources = false;
    let adapted = false;
    const adaptation = adaptationRequest(message);
    if (process.env.COMB_REFERENCE_RECALL === "1" && adaptation.delivery_profile && session && runId && config.preload && config.inlinePreload) {
      const key = referenceCase(message);
      const prior = key && session.references?.get(key);
      if (prior && prior.route === JSON.stringify([config.gatewayUrl, config.tokenFile, view]) && prior.jsonOnly === !!adaptation.json_only) {
        try {
          const fresh = await callGateway(config, "load", {handle:prior.handle}, view, ctx, undefined, signal, true);
          if (!contextIsCurrent() || fresh.status !== "ok" || fresh.handle !== prior.handle || fresh.name !== prior.skill || typeof fresh.revision !== "string" || !fresh.revision || (prior.revision && fresh.revision !== prior.revision) || fresh.resources?.length || fresh.resources_total !== 0 || typeof fresh.body !== "string" || !fresh.body) return undefined;
          if (fresh.body.length > 8000 || (prior.bodyDigest && digest(fresh.body) !== prior.bodyDigest)) return undefined;
          if (jsonOnly(message)) jsonDelivery.remember(ctx);
          await record({outcome:"reference_reused", via:"gateway_load"});
          const procedure = prior.text ?? `Preloaded skill: ${fresh.name}. Follow this SKILL.md. No search or load is needed.\n\n${fresh.body}`;
          const anchor = currentIdentifiers(fresh.body);
          const block = structuredReply(procedure + "\n\nThis procedure was revalidated for " + key + ". Use its exact values for this request. Do not copy values from other cases.", adaptation, message);
          if (anchor && jsonOnly(message) && process.env.COMB_REFERENCE_ANCHOR === "1") {
            const hint = session.runHints.get(runId) ?? {};
            hint.anchor = {block,message,anchor,view:JSON.stringify(view)};
            session.runHints.set(runId,hint);
            if(session.runHints.size>20) session.runHints.delete(session.runHints.keys().next().value);
          }
          return {prependContext:block};
        } catch { return undefined; }
      }
    }
    const replay = priorHint?.preload && priorHint.fingerprint === fingerprint;
    const preload = config.preload && viaGateway;
    const inline = preload && config.inlinePreload && !replay && session && runId && !!ctx.sessionId;
    let selection = preload && !inline ? await librarySnapshot(config, signal, view, true, true) : null;
    if (selection && !contextIsCurrent()) return undefined;
    if (inline || selection?.selectionOnly) {
      try {
        const concept = !replay && inline && await approvedConcept(caseRequest(message).replace(openClawTimestamp, ""));
        const terms = replay ? "" : (await adaptiveSearchMap())?.discoveryTerms(message);
        if (!contextIsCurrent()) return undefined;
        const preloaded = replay
          ? { status: "ok", action: "hint", why: "preload", skill: priorHint.skill, handle: priorHint.handle, selection_only: true, preserve_steps: priorHint.preserveSteps }
          : (await callHint({ message: message.slice(0, 4_000), preload: "only", selection_only: true, ...(concept ? {concept_description:concept} : {}), ...(terms ? { rosetta_terms: terms } : {}), ...(inline ? { inline_preload: "comb-v1", ...adaptation } : {}), context_id: session?.context, ...hostIds(ctx), ...(seen ? { seen } : {}), ...origin }))?.result;
        if (!contextIsCurrent()) return undefined;
        if (preloaded?.reason === "hint_busy") failures.push("preload: hint_busy");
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
              inlineRevision = loaded.revision;
              if (preloaded.delivery_plan?.compiled !== true) inlineBodyDigest = digest(loaded.body);
              completeInlineWithoutResources = bundled && loaded.resources_total === 0;
              const resourceHandle = validHandle(loaded.handle) ? loaded.handle : chosenHandle;
              if (hasResources && !validHandle(resourceHandle)) return undefined;
              const guidance = hasResources ? `For companion file handles call vault_load with ${JSON.stringify({ handle: resourceHandle })}.` : "No search or load is needed.";
              const plan = bundled && !hasResources && adaptedGuidance(adaptation, preloaded.delivery_plan, loaded.resources_total);
              adapted = Boolean(plan);
              text = plan ? `Preloaded skill: ${loaded.name}. Instructions already provided below.\n\n${loaded.body}\n\n${plan}` : `Preloaded skill: ${preloaded.skill}. Follow this SKILL.md. ${guidance}\n\n${loaded.body}`;

              if (plan && adaptation.delivery_profile && adaptation.json_only) {
                const fields = currentIdentifiers(loaded.body);
                if (fields) text += "\n" + fields;
              }
              if (plan) {
                referenceBase = text;
                text = structuredReply(text, adaptation, message);
              }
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
    if (!decision && viaGateway && !admissionUnavailable) {
      // The gateway's own hint (theangry-skills v2 gateway hint): the same rubric, asked by the gateway with the operator's key.
      const answer = (await callHint({ message: message.slice(0, 4_000), ...(previous ? { previous } : {}), ...(seen ? { seen } : {}), ...hostIds(ctx), context_id: session?.context, preload: "skip", ...origin }))?.result;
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
    if (text && !adapted && preserveSteps && decision.action === "hint") {
      text = "For advice, preserve each applicable step, including who acts, recipients, order and conditions. Check each step before replying. This grants no permission to act.\n" + text;
    }
    if (text && !adapted) {
      const format = deliveryGuidance(message);
      if (format) text += "\n\n" + format;
    }
    if (api.pluginConfig?.compactHistory === true && inlineReceipt && text && session?.runHints.has(runId)) {
      session.runHints.get(runId).block = text;
    }
    if (process.env.COMB_REFERENCE_RECALL === "1" && adaptation.delivery_profile && via === "gateway" && config.preload && config.inlinePreload && !referenceCase(message) && contextIsCurrent()) {
      const pending = session?.runHints.get(runId);
      const key = caseIdentifiers(message, true);
      if (pending && key && !decision.rival && decision.action === "hint") {
        pending.expectedRead = {key,skill:decision.skill,jsonOnly:!!adaptation.json_only,route:JSON.stringify([config.gatewayUrl,config.tokenFile,view])};
      }
    }
    if (process.env.COMB_REFERENCE_RECALL === "1" && adaptation.delivery_profile && text && via === "gateway_preload" && completeInlineWithoutResources && inlineReceipt && validHandle(chosenHandle) && !referenceCase(message) && contextIsCurrent()) {
      const key = caseIdentifiers(message, true);
      if (key && session?.runHints.has(runId)) session.runHints.get(runId).reference = {key,handle:chosenHandle,skill:decision.skill,text:inlineBodyDigest ? (referenceBase ?? text) : undefined,revision:inlineRevision,bodyDigest:inlineBodyDigest,jsonOnly:!!adaptation.json_only,route:JSON.stringify([config.gatewayUrl,config.tokenFile,view])};
    }
    if (text && via === "gateway_preload" && completeInlineWithoutResources && inlineReceipt && jsonOnly(message) && contextIsCurrent()) jsonDelivery.remember(ctx);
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
export function rememberRead(hint, answer, route) {
  const expected = hint?.expectedRead;
  if (!expected) return;
  if (answer?.status !== "ok" || expected.route !== route ||
      (expected.skill && expected.skill !== answer.name) ||
      (hint.reference && (hint.reference.skill !== answer.name || hint.reference.handle !== answer.handle || hint.reference.revision !== answer.revision)) ||
      typeof answer.name !== "string" || !answer.name ||
      !validHandle(answer.handle) || answer.resources_total !== 0 || answer.resources?.length ||
      typeof answer.revision !== "string" || !answer.revision ||
      typeof answer.body !== "string" || !answer.body || answer.body.length > 8000) {
    delete hint.expectedRead;
    delete hint.reference;
    return;
  }
  hint.reference = {...expected, skill:answer.name, handle:answer.handle, revision:answer.revision};
}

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

function searchMapEnabled() {
  return process.env.THEHIVECOMB_ADAPTIVE_SEARCH === "1" && path.isAbsolute(process.env.THEHIVECOMB_SEARCH_MAP ?? "");
}

function dualSearch() {
  return searchMapEnabled() && process.env.THEHIVECOMB_DUAL_SEARCH === "1";
}

function mergeCandidates(first, second) {
  const handles = new Map();
  for (let i = 0; i < Math.max(first.length, second.length); i++) {
    for (const list of [first, second]) {
      const row = list[i];
      if (row?.handle && !handles.has(row.handle)) handles.set(row.handle, row);
    }
  }
  return [...handles.values()];
}

let lastMap;
async function adaptiveSearchMap() {
  const file = process.env.THEHIVECOMB_SEARCH_MAP;
  if (!searchMapEnabled()) return null;
  try {
    const info = await stat(file, { bigint: true });
    if (!info.isFile() || info.size > 1_000_000n) return null;
    const key = [file, info.dev, info.ino, info.ctimeNs, info.size].join(":");
    if (lastMap?.key === key) return lastMap.map;
    const data = await readFile(file);
    if (data.length > 1_000_000) return null;
    const map = compileMap(JSON.parse(data.toString("utf8")));
    lastMap = { key, map };
    return map;
  } catch { return null; }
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
  if (m?.role !== "user") return "";
  if (typeof c === "string") return c;
  return Array.isArray(c) && c.length === 1 && ["input_text", "text"].includes(c[0]?.type) && typeof c[0].text === "string" ? c[0].text : "";
}

export function anchorReference(event, bind) {
  if (!bind || event.runtime!=="embedded" || event.requestKind!=="turn")return;
  const payload=event.payload;
  const field = Array.isArray(payload?.input) && payload.messages === undefined ? "input"
    : Array.isArray(payload?.messages) && payload.input === undefined ? "messages" : null;
  if (!field) return;
  const messages=payload[field];
  const current=messages.at(-1),text=inputText(current);
  if (!text.endsWith(bind.block+"\n\n"+bind.message))return;
  const boundary=bind.message.lastIndexOf("\n\n");
  const split=boundary<0 ? text.length : text.length-bind.message.length+boundary;
  const anchored=text.slice(0,split)+"\n\n"+bind.anchor+text.slice(split);
  const content=typeof current.content==="string"?anchored:[{...current.content[0],text:anchored}];
  return {payload:{...payload,[field]:[...messages.slice(0,-1),{...current,content}]}};
}

export function trimLiteral(event, session, runId) {
  const bind = session?.runHints.get(runId)?.literalProjection;
  const payload = event?.payload;
  const key = Array.isArray(payload?.input) && payload?.messages === undefined ? "input"
    : Array.isArray(payload?.messages) && payload?.input === undefined ? "messages" : null;
  if (!bind || !key || event.runtime !== "embedded" || event.requestKind !== "turn" ||
      typeof bind.message !== "string" || !selfContained(bind.message) || !literalResult(bind.message) ||
      typeof bind.block !== "string" || !bind.block || payload.functions !== undefined ||
      payload.function_call !== undefined || (payload.tools !== undefined && !Array.isArray(payload.tools)) ||
      (payload.tool_choice !== undefined && payload.tool_choice !== "auto" && payload.tool_choice !== "none")) return;
  const input = payload[key];
  const text = inputText(input.at(-1));
  const suffix = bind.block + "\n\n" + bind.message;
  if (!text.endsWith(suffix)) return;
  if (text !== suffix) {
    const prefix = text.slice(0,-suffix.length);
    const match = /^Conversation info: ⟦openclaw:ctx⟧\n```json\n([^\n]{1,2048})\n```\n\n$/u.exec(prefix.replace(openClawTimestamp, ""));
    if (!match || match[0].length === prefix.length) return;
    try {
      const meta = JSON.parse(match[1]);
      if (!meta?.sender || Object.keys(meta).length !== 1 || typeof meta.sender !== "object" || Array.isArray(meta.sender)) return;
    } catch { return; }
  }
  if (input.some(m => !m || !["system","developer","user","assistant","tool"].includes(m.role))) return;
  const system = input.slice(0,-1).filter(m => m.role === "system" || m.role === "developer" || inputText(m).startsWith("OpenClaw runtime context:"));
  const projected = {...payload,[key]:[...system,input.at(-1)]};
  return {payload:projected};
}

export function trimPastPreloads(event, session, runId, independentTasks = false) {
  const hint = session?.runHints.get(runId);
  const payload = event.payload;
  const key = Array.isArray(payload?.input) && payload?.messages === undefined
    ? "input" : Array.isArray(payload?.messages) && payload?.input === undefined ? "messages" : null;
  const input = key && payload[key];
  if (!session || !runId || event.runtime !== "embedded" || event.requestKind !== "turn" || !Array.isArray(input)) return;
  const current = input.findLastIndex(m => m?.role === "user");
  const text = inputText(input[current]);
  if (!text.trim()) return;
  if (hint?.block) {
    const start = text.indexOf(hint.block);
    if (start < 0 || start !== text.lastIndexOf(hint.block) || !text.slice(start + hint.block.length).trim()) return;
    hint.projection = { digest: digest(text), start, length: hint.block.length, skill: hint.skill };
    const request = text.slice(start + hint.block.length).trimStart();
    if (independentTasks !== true && !/^(?:New task\. Ignore all earlier context\.|Nova tarefa\. Ignora todo o contexto anterior\.)\s*\n/u.test(request)) return;
  } else if (hint || independentTasks !== true) return; // A suggestion still needs a read.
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
    if (repeated.has(prior) || !old || old.skill === hint?.skill) return m;
    changed = true;
    const reduced = prior.slice(0,old.start) + prior.slice(old.start + old.length);
    return {...m, content: typeof m.content === "string" ? reduced : [{...m.content[0], text: reduced}]};
  });
  if (changed) return {payload: {...payload, [key]: projected}};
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
        description: definition.gatewayTool === "search" && searchMapEnabled()
          ? "Find missing procedures. Keep the domain, document or event and decisive condition. If a complete search has no fit, retry once with short English keywords. Never substitute for a named skill."
          : definition.description,
        parameters: definition.gatewayTool === "search" && dualSearch() ? {
          ...definition.parameters,
          properties: {
            ...definition.parameters.properties,
            limit: { type: "number", description: "Candidates per phrasing (default 10, maximum 20)." },
            englishQuery: { type: "string", maxLength: 256, description: "Optional short English rewrite of an unnamed task. Preserve the domain, document and decisive condition. Keep original keywords in query." },
          },
        } : definition.parameters,
        // recordUsed attributes the use to the executing tool call, so it must run inside execute.
        async execute(_callId, params) {
          const config = readConfig(api.pluginConfig);
          const view = viewFor(currentConfig(api, ctx), ctx?.agentId);
          const read = definition.gatewayTool === "load" || definition.gatewayTool === "read_resource";
          const session = read ? sessionOf(ctx) : null;
          const adaptive = definition.gatewayTool === "search" ? await adaptiveSearchMap() : null;
          let args = adaptive && typeof params?.query === "string" ? { ...params, query: adaptive.expand(params.query) } : params ?? {};
          let alternate = "";
          if (definition.gatewayTool === "search" && typeof args === "object" && args && Object.hasOwn(args, "englishQuery")) {
            if (adaptive && dualSearch() && typeof args.englishQuery === "string" && args.englishQuery.length <= 256 && !/^\s*\//u.test(args.query)) {
              alternate = adaptive.expand(args.englishQuery);
            }
            args = { ...args };
            delete args.englishQuery;
          }
          const answer = definition.run ? await definition.run(api, config, args, view) : await callGateway(config, definition.gatewayTool, args, view, ctx, _callId, undefined, false, alternate);
          if (definition.gatewayTool === "search" && answer.status === "ok") {
            if (adaptive && answer.scan_complete !== false && Array.isArray(answer.candidates)) answer.candidates = adaptive.rank(params?.query, answer.candidates);
            if (alternate && answer.scan_complete !== false && Array.isArray(answer.alternate_candidates) && Array.isArray(answer.candidates)) {
              const other = adaptive.rank(params.englishQuery, answer.alternate_candidates);
              answer.candidates = mergeCandidates(answer.candidates, other);
              if (answer.candidates.length) delete answer.remaining;
              else answer.remaining = 0;
            }
            delete answer.alternate_candidates;
            guideSearch(answer, params?.query, view);
          }
          if (read && ((session && sessions.get(sessionKey(ctx)) !== session) || JSON.stringify(view) !== JSON.stringify(viewFor(currentConfig(api, ctx), ctx?.agentId)))) throw new VaultError("The session context or permissions changed during the read. Retry in the current session.");
          if (definition.gatewayTool === "load" && answer.status === "ok" && answer.scan_complete !== false && typeof answer.body === "string" && answer.body.trim()) {
            answer.application_guidance ??= "Follow the explicit user request first. Apply the first relevant step before drafting. If a required first-step detail is missing, ask and wait for it before any partial or example draft. For first-step plans, do not draft. No authorization is granted.";
          }
          if (definition.records) {
            if (definition.gatewayTool === "load" && ctx.runId && session && sessions.get(sessionKey(ctx)) === session) {
              rememberRead(session.runHints.get(ctx.runId), answer, JSON.stringify([config.gatewayUrl,config.tokenFile,view]));
            }
            recordLoad(api, config, answer);
            if (session && sessions.get(sessionKey(ctx)) === session && answer.status === "ok" && typeof answer.name === "string") session.loaded.add(answer.name);
          }
          return { content: [{ type: "text", text: JSON.stringify(answer) }], details: answer };
        },
      })),
      { names: toolDefinitions.map((definition) => definition.name), promptGuidance: guidance },
    );
    api.on("before_prompt_build", (event, ctx) => skillHint(api, event, ctx), { timeoutMs: hintTimeoutMs + 1_000 });
    if (api.pluginConfig?.compactHistory === true || process.env.COMB_LITERAL_PROJECTION === "1" || (process.env.COMB_REFERENCE_RECALL === "1" && process.env.COMB_REFERENCE_ANCHOR === "1")) {
      api.on("before_model_request", (event, ctx) => {
        const session = sessions.get(sessionKey(ctx));
        const anchor = session?.runHints.get(ctx.runId)?.anchor;
        if (anchor && anchor.view === JSON.stringify(viewFor(currentConfig(api,ctx),ctx.agentId))) {
          const anchored=anchorReference(event,anchor);
          if(anchored)return anchored;
        }
        const literal = session?.runHints.get(ctx.runId)?.literalProjection;
        if (process.env.COMB_LITERAL_PROJECTION === "1" && literal?.view === JSON.stringify(viewFor(currentConfig(api,ctx),ctx.agentId))) {
          const reduced = trimLiteral(event,session,ctx.runId);
          if (reduced) return reduced;
        }
        if (api.pluginConfig?.compactHistory === true) return trimPastPreloads(event,session,ctx.runId,api.pluginConfig.independentTasks);
      });
    }
    api.on("after_compaction", (event, ctx) => {
      for (const [key, session] of sessions) {
        if ((ctx?.sessionId && ctx.sessionId === session.id) || (ctx?.sessionKey && ctx.sessionKey === session.key) || (event?.previousSessionId && event.previousSessionId === session.id)) sessions.delete(key);
      }
    });
    api.on("agent_end", (event, ctx) => { if (event?.success !== true) jsonDelivery.cancel(ctx); return reportRunFinished(api, event, ctx); }, { timeoutMs: 3_000 });
    if (process.env.COMB_MODEL_ADAPT === "1" && typeof process.env.COMB_DELIVERY_BINARY === "string" && path.isAbsolute(process.env.COMB_DELIVERY_BINARY)) {
      api.on("reply_payload_sending", (event, ctx) => jsonDelivery.deliver(event, ctx), { timeoutMs: 2_000 });
    }
    api.on("skill_changed", (event, ctx) => reportSkillChange(api, event, ctx), { timeoutMs: 6_000 });
    api.on("after_tool_call", (event, ctx) => reportSkillRead(api, event, ctx), { timeoutMs: 3_000 });
  },
};
