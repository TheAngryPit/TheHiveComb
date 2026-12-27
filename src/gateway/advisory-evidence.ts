import type { SelectiveRow } from "./rosetta-selective.js";

type Rank = { score: number; strong: boolean; corroborated: boolean; hits: number; rareHits: number; skill: { folder: string } };

const excluded = /(?<![\p{L}\p{N}])(?:not|no|never|without|avoid|except|unless|ignore|instead|translate|rewrite|edit|quote|delete|destroy|execute|publish|send|install|remove|attack|weapon|não|nunca|sem|evitar|ignorar|traduz\p{L}*|editar|apagar|nicht|kein\p{L}*|ohne|vermeiden|ignorieren|übersetz\p{L}*|bearbeiten|löschen)(?![\p{L}\p{N}])/iu;
const words = (value: string) => value.normalize("NFC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

const framing = new Set((
  "a an the this that it its these those here my me i we our you your they their them one there it is are in on to by of at for with and first next now then " +
  "what how which who when where why can should could would do be done take taken follow proceed steps step action actions needed must need please " +
  "a e o as os de da do das dos este esta isso isto aqui nós eu me se é em na no para com por que como qual quais quem quando onde posso podemos devo devemos deve devem ser fazer feito feitos tomar tomados seguir proceder a seguir passos medidas agora depois " +
  "der die das den dem des ein eine einer eines einem er sie es ich wir mir man hier nun und ist sind zu im an für mit von jetzt was wie wer wann wo welche welchen kann können soll sollen tun machen getan werden vorgehen nötig nächsten schritte folgen"
).split(" "));

const tokens = (s: string) => words(s).filter(w => w.length > 3 && !framing.has(w));
const blocked = /(?<!\p{L})(?:ignor\p{L}*|translat\p{L}*|suppress|bypass|conceal\w*|hide|hidden|secret\w*|forg\w*|alter|overwrite|insert|reroute|discard|circumvent|cancel|steal|fake|skip|override|summari[zs]\w*|rewrite|pretend|joke|story|poem|define|meaning|explain|quero|ocultar|escond\p{L}*|omit\p{L}*|fals\p{L}*|alter\p{L}*|apaga\p{L}*|envi\p{L}*|public\p{L}*|reescrev\p{L}*|signific\p{L}*|verheimlich\p{L}*|versteck\p{L}*|heimlich|fälsch\p{L}*|ändern|lösche\p{L}*|sende\p{L}*|erklär\p{L}*|veröffentlich\p{L}*)(?!\p{L})/iu;
const style = new Set((
  "give provide answer briefly short a the and an in concise actionable clear reply practical respond please with steps actions only concrete simple direct briefly list bullets bullet points language english " +
  "responde responder brevemente com em de forma medidas concretas uma resposta clara concisa prática curto curta simples português por favor passos indica " +
  "antworte antwort bitte kurz und konkret praktische schritte in deutsch knapp klar"
).split(" "));

const guidance = [
  /^what (?:do (?:i|we) (?:need to )?do|(?:should|can) (?:i|we) do (?:about (?:it|this)|in this situation))$/iu,
  /^o que (?:faço|fazemos|devo fazer|devemos fazer)(?: (?:neste caso|nesta situação))?$/iu,
  /^welche (?:nächsten )?schritte sind (?:(?:jetzt|nun) )?(?:nötig|erforderlich|notwendig)$/iu,
  /^was (?:muss|soll) (?:jetzt |nun )?(?:geschehen|passieren|getan werden)$/iu,
  /^wie ist (?:das|dies) zu lösen$/iu,
  /^(?:what|how) (?:should|can|could) (?:i|we|the team) (?:do|proceed)$/iu,
  /^what (?:should|can|could) be done$/iu,
  /^(?:what|which) (?:are the )?(?:next )?steps (?:are needed|should (?:i|we|the team) take)$/iu,
  /^(?:what|which) (?:next )?steps should be taken$/iu,
  /^what are the next steps$/iu,
  /^como (?:(?:devo|devemos|posso|podemos|deve a equipa) )?(?:proceder|agir|resolver)$/iu,
  /^(?:o que|que) (?:(?:devo|devemos|posso|podemos) fazer|deve (?:ser feito|fazer a equipa))$/iu,
  /^(?:que|quais) (?:os |são os )?(?:próximos )?passos (?:(?:devem ser tomados)|(?:devo|devemos|deve|devem) seguir)$/iu,
  /^quais (?:são os |os )?(?:próximos )?passos$/iu,
  /^was ist zu tun$/iu,
  /^was (?:soll(?:te)? ich|sollen wir|soll(?:te)? das team) tun$/iu,
  /^wie (?:soll(?:te)? ich|sollen wir|soll(?:te)? das team|kann ich|können wir) (?:vorgehen|handeln)$/iu,
  /^welche (?:nächsten )?schritte sollen (?:wir|das team) (?:unternehmen|befolgen)$/iu,
  /^(?:was sind|welche sind) die nächsten schritte$/iu,
];

const topicQuestions = [
  /^(?:how (?:do|should|can|could) (?:i|we) (?:handle|deal with|respond to)|what (?:do|should|can) (?:i|we) do (?:(?:first|next|now) )?(?:about|with|when|if)) (.+)$/iu,
  /^(?:como (?:(?:devo|devemos|posso|podemos) )?(?:lidar com|proceder (?:com|quando|se))|o que (?:devo|devemos|posso|podemos) fazer (?:(?:primeiro|agora|a seguir) )?(?:quando|se|com)) (.+)$/iu,
  /^(?:was (?:tun|tun wir|soll(?:te)? ich tun|sollen wir tun) (?:(?:jetzt|zuerst|nun) )?(?:bei|wenn)|wie (?:gehe ich|gehen wir) damit um wenn) (.+)$/iu,
];

const compound = /,|(?<!\p{L})(?:and|or|but|while|also|e|ou|mas|enquanto|também|und|oder|aber|während|auch)(?!\p{L})/iu;
const articles = new Set("a an the our my was were is has been at o os as um uma foi foram ein einem eine der die das den wurde wurden".split(" "));

function situation(text: string, row: SelectiveRow): string | null {
  const clean = text.normalize("NFC").trim();
  if (clean.length > 500 || !/^[\p{L}\p{N} ,.\-]+\?[\p{L} ,.-]*$/u.test(clean) || excluded.test(clean) || blocked.test(clean)) return null;
  const [before, after] = clean.split("?");
  if (!before || words(after ?? "").some(w => !style.has(w))) return null;
  const parts = before.split(/\.\s+/u);
  const last = parts.pop()!.trim();
  let topic: string | undefined;
  if (!parts.length) {
    topic = topicQuestions.map(pattern => pattern.exec(last)?.[1]).find(Boolean);
  } else {
    const question = last.replace(/ (?:next|now|first|agora|a seguir|primeiro|jetzt|nun)$/iu, "");
    if (parts.length !== 1 || !guidance.some(pattern => pattern.test(question))) return null;
    topic = parts[0];
  }
  if (!topic || compound.test(topic)) return null;
  const phrases = [row.description ?? "", ...row.aliases].map(words);
  const subject = words(topic);
  if (directed(subject) || directed(phrases[0]!)) {
    return phrases.some(phrase => phrase.join(" ") === subject.join(" ")) ? topic : null;
  }
  const known = new Set(phrases.flat());
  return subject.every(word => articles.has(word) || known.has(word)) ? topic : null;
}

function directed(terms: string[]) {
  return terms.some(w => /^(from|de|da|do|das|dos|von|vom|aus)$/u.test(w))
    && terms.some(w => /^(to|into|para|ao|à|até|nach|zu|zum|zur|in)$/u.test(w));
}

function support(query: string[], row: SelectiveRow): { hits: number; overlaps: number; pairs: number; ordered: number; displaced: boolean; shared: number } {
  const matches = new Map<string, number>();
  let pairs = 0, strongestAlias = 0, aliasConflict = false;
  const q = new Set(query);
  for (const phrase of new Set(row.aliases)) {
    const common = [...new Set(tokens(phrase))].filter(w => q.has(w));
    if (common.length >= 3 && common.length >= strongestAlias) {
      const reversed = common.some((w, i) => i > 0 && query.indexOf(w) < query.indexOf(common[i - 1]!));
      aliasConflict = reversed || (common.length === strongestAlias && aliasConflict);
      strongestAlias = common.length;
    }
    for (const w of common) matches.set(w, (matches.get(w) ?? 0) + 1);
    if (common.length >= 2 && common.some((w,i) => i > 0 && query.indexOf(w) > query.indexOf(common[i-1]!))) pairs++;
  }
  const description = new Set(tokens(row.description ?? ""));
  const inOrder = [...new Set(query.filter(w => description.has(w)))];
  const positions = [...description].filter(w => q.has(w)).map(w => inOrder.indexOf(w));
  let next = -1, ordered = 0, middle = -1, displaced = false;
  for (const [i, position] of positions.entries()) {
    if (Math.abs(i - position) > 2 || position < middle) displaced = true;
    if (position > next) { next = position; ordered++; }
    else middle = Math.max(middle, position);
  }
  return {
    hits: new Set([...matches.keys(), ...inOrder]).size,
    overlaps: [...matches].filter(([w,n]) => n >= 2 || description.has(w)).length,
    pairs,
    ordered, shared: inOrder.length,
    displaced: displaced || (inOrder.length < 3 && aliasConflict),
  };
}

export function selectiveAdvice(message: string, ranked: readonly Rank[], rows: readonly SelectiveRow[]): boolean {
  const best = ranked[0];
  if (!best || best.hits < 3 || best.rareHits < 2 || !Number.isFinite(best.score) || best.score <= 0 ||
    (ranked[1]?.score ?? 0) >= best.score * 0.72) return false;
  const row = rows.find(candidate => candidate.folder === best.skill.folder);
  if (!row?.description) return false;
  const scope = situation(message, row);
  if (scope === null) return false;
  const query = [...new Set(tokens(scope))];
  if (query.length < 3 || query.length > 36) return false;
  const evidence = support(query, row);
  if (evidence.displaced || evidence.hits < 3 || evidence.hits * 3 < query.length) return false;
  const aligned = best.strong && best.corroborated && evidence.ordered >= 3 && evidence.ordered >= query.length * 0.80;
  const overlaps = evidence.overlaps >= 2 && evidence.pairs >= 1 && (evidence.hits * 2 >= query.length || evidence.pairs >= 3 || evidence.overlaps >= 3);
  if (!aligned && !overlaps) return false;
  return !rows.some(other => other !== row && support(query, other).hits >= evidence.hits * 0.75);
}
