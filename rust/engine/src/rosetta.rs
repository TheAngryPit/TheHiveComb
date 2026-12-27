use serde_json::{Value, json};
use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet, VecDeque};

const MAX_ENTRIES: usize = 4096;
const MAX_FIELD_CHARS: usize = 8192;
const MAX_TERMS: usize = 256;
const MAX_QUERY_CHARS: usize = 4000;

struct Entry {
    terms: BTreeMap<String, u8>,
    title: BTreeSet<String>,
    evidence: BTreeSet<String>,
}
thread_local! { static CACHE: RefCell<VecDeque<(u64, Index)>> = const { RefCell::new(VecDeque::new()) }; }

fn fold(c: char) -> char {
    match c {
        'á' | 'à' | 'â' | 'ã' | 'ä' | 'å' => 'a',
        'ç' => 'c',
        'é' | 'è' | 'ê' | 'ë' => 'e',
        'í' | 'ì' | 'î' | 'ï' => 'i',
        'ñ' => 'n',
        'ó' | 'ò' | 'ô' | 'õ' | 'ö' => 'o',
        'ú' | 'ù' | 'û' | 'ü' => 'u',
        'ý' | 'ÿ' => 'y',
        'ß' => 's',
        _ => c,
    }
}
fn canonical(w: &str) -> String {
    let mapped = match w {
        "ficheiro" | "ficheiros" | "arquivo" | "arquivos" | "datei" | "dateien" => "file",
        "pasta" | "pastas" | "ordner" | "verzeichnis" => "folder",
        "testar" | "teste" | "testes" | "testen" | "tests" => "test",
        "seguranca" | "sicherheit" => "security",
        "privacidade" | "datenschutz" => "privacy",
        "criar" | "criacao" | "erstellen" | "erstellung" => "create",
        "codigo" | "quellcode" => "code",
        "agente" | "agentes" | "agenten" => "agent",
        "desempenho" | "leistung" => "performance",
        "memoria" | "speicher" => "memory",
        "vazamento" | "fuga" | "leck" => "leak",
        "ler" | "leitura" | "lesen" => "read",
        "pesquisar" | "pesquisa" | "procurar" | "suchen" | "suche" => "search",
        "rever" | "revisao" | "prufen" | "uberprufen" => "review",
        "traduzir" | "traducao" | "ubersetzen" | "ubersetzung" => "translate",
        "janela" | "janelas" | "fenster" => "window",
        "texto" => "text",
        "editar" | "bearbeiten" => "edit",
        "escrever" | "schreiben" => "write",
        "sincronizar" | "sincronizacao" | "synchronisieren" => "sync",
        "calendario" | "kalender" => "calendar",
        "meeting" | "meetings" | "reuniao" | "reunioes" | "besprechung" | "besprechungen" => {
            "meeting"
        }
        "mensagem" | "mensagens" | "nachricht" | "nachrichten" => "message",
        "imagem" | "imagens" | "bild" | "bilder" => "image",
        "documento" | "documentos" | "dokument" | "dokumente" => "document",
        "projeto" | "projetos" | "projekt" | "projekte" => "project",
        "verificar" | "verificacao" => "check",
        "analisar" | "analise" | "analysieren" => "analyze",
        "eliminar" | "apagar" | "loschen" => "delete",
        "atualizar" | "aktualisieren" => "update",
        "instalar" | "instalacao" | "installieren" => "install",
        "repositorio" => "repository",
        "configuracao" | "konfiguration" => "configuration",
        "permissao" | "permissoes" => "permission",
        "erro" | "fehler" => "error",
        "corrigir" | "beheben" => "fix",
        "utilizador" | "benutzer" => "user",
        _ => return stem(w),
    };
    mapped.to_owned()
}

fn stem(w: &str) -> String {
    if w.len() > 5 && w.ends_with("ies") {
        return format!("{}y", &w[..w.len() - 3]);
    }
    if w.len() > 6 && w.ends_with("ing") {
        let root = &w[..w.len() - 3];
        return root.to_owned();
    }
    if w.len() > 5 && w.ends_with("ed") {
        return w[..w.len() - 2].to_owned();
    }
    if w.len() > 4
        && w.ends_with('s')
        && !w.ends_with("ss")
        && !w.ends_with("us")
        && !w.ends_with("is")
    {
        return w[..w.len() - 1].to_owned();
    }
    w.to_owned()
}
fn stop(w: &str) -> bool {
    matches!(
        w,
        "the"
            | "and"
            | "for"
            | "with"
            | "from"
            | "into"
            | "about"
            | "that"
            | "this"
            | "when"
            | "how"
            | "what"
            | "which"
            | "use"
            | "using"
            | "your"
            | "you"
            | "can"
            | "please"
            | "want"
            | "need"
            | "help"
            | "without"
            | "para"
            | "com"
            | "uma"
            | "que"
            | "como"
            | "quando"
            | "sem"
            | "nao"
            | "por"
            | "dos"
            | "das"
            | "und"
            | "der"
            | "die"
            | "ein"
            | "eine"
            | "mit"
            | "fur"
            | "von"
            | "wie"
            | "was"
            | "ohne"
            | "nicht"
            | "les"
            | "des"
            | "pour"
            | "con"
            | "los"
            | "las"
    )
}
fn words(text: &str, limit: usize) -> BTreeSet<String> {
    let mut result = BTreeSet::new();
    let mut word = String::new();
    let mut prev_lower = false;
    let add = |word: &mut String, result: &mut BTreeSet<String>| {
        if word.chars().count() >= 3
            && !word.chars().all(char::is_numeric)
            && !stop(word)
            && result.len() < MAX_TERMS
        {
            result.insert(canonical(word));
        }
        word.clear();
    };
    for c in text.chars().take(limit) {
        if c.is_alphanumeric() {
            if c.is_uppercase() && prev_lower {
                add(&mut word, &mut result);
            }
            for lower in c.to_lowercase() {
                word.push(fold(lower));
            }
            prev_lower = c.is_lowercase();
        } else {
            add(&mut word, &mut result);
            prev_lower = false;
        }
    }
    add(&mut word, &mut result);
    result
}
fn positive(line: &str) -> &str {
    let bounded: String = line.chars().take(MAX_FIELD_CHARS).collect();
    let lower = bounded.to_ascii_lowercase();
    let cut = [
        "do not use",
        "don't use",
        "never use",
        "not for",
        "avoid using",
        "não usar",
        "nao usar",
        "nunca usar",
        "nicht verwenden",
        "nicht benutzen",
        ", without ",
        ", sem ",
        ", ohne ",
    ]
    .iter()
    .filter_map(|s| lower.find(s))
    .min()
    .unwrap_or(line.len());
    &line[..cut]
}
fn compile(v: &Value) -> Entry {
    let title = words(v["name"].as_str().unwrap_or(""), MAX_FIELD_CHARS);
    let description = words(
        positive(v["description"].as_str().unwrap_or("")),
        MAX_FIELD_CHARS,
    );
    let mut evidence = description.clone();
    let body: String = v["body"]
        .as_str()
        .unwrap_or("")
        .chars()
        .take(MAX_FIELD_CHARS * 4)
        .collect();
    let mut front = body.starts_with("---\n") || body.starts_with("---\r\n");
    let mut fence: Option<char> = None;
    let mut use_when = false;
    for (i, line) in body.lines().enumerate() {
        if i >= 2048 {
            break;
        }
        let t = line.trim();
        if front {
            if i > 0 && t == "---" {
                front = false;
            }
            continue;
        }
        if t.starts_with("```") || t.starts_with("~~~") {
            let c = t.chars().next().unwrap();
            if fence == Some(c) {
                fence = None;
            } else if fence.is_none() {
                fence = Some(c);
            }
            continue;
        }
        if fence.is_some() {
            continue;
        }
        if t.starts_with('#') {
            let heading = t.trim_start_matches('#').trim();
            use_when = matches!(
                heading.to_lowercase().as_str(),
                "use when" | "quando usar" | "wann verwenden"
            );
            if heading.chars().count() <= 96 && !heading.to_ascii_lowercase().contains("negative") {
                evidence.extend(words(positive(heading), 96));
            }
        } else if use_when && !t.is_empty() {
            evidence.extend(words(positive(t), 512));
        }
        if evidence.len() >= MAX_TERMS {
            break;
        }
    }
    let mut terms = BTreeMap::new();
    for term in words(v["aliases"].as_str().unwrap_or(""), MAX_FIELD_CHARS) {
        terms.insert(term, 1);
    }
    for t in &evidence {
        terms.insert(t.clone(), 1);
    }
    for t in &description {
        terms.insert(t.clone(), 2);
    }
    for t in &title {
        terms.insert(t.clone(), 3);
    }
    Entry {
        terms,
        title,
        evidence,
    }
}
struct Posting {
    index: usize,
    weight: u8,
    corroborates: bool,
}

#[derive(Default)]
struct Match {
    score: f64,
    hits: usize,
    corroborated: bool,
    rare_hits: usize,
    fuzzy: bool,
}

struct Index {
    count: usize,
    postings: BTreeMap<String, Vec<Posting>>,
}

impl Index {
    fn build(rows: &[Value]) -> Self {
        let count = rows.len().min(MAX_ENTRIES);
        let mut postings: BTreeMap<String, Vec<Posting>> = BTreeMap::new();
        for (index, row) in rows.iter().take(count).enumerate() {
            let entry = compile(row);
            for (term, weight) in entry.terms {
                let corroborates = entry.evidence.contains(&term) && !entry.title.contains(&term);
                postings.entry(term).or_default().push(Posting {
                    index,
                    weight,
                    corroborates,
                });
            }
        }
        Self { count, postings }
    }

    fn rank(&self, input: &Value) -> Value {
        let mut visible = vec![false; self.count];
        for i in input["visible"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(Value::as_u64)
        {
            if let Ok(i) = usize::try_from(i)
                && i < self.count
            {
                visible[i] = true;
            }
        }
        let count = visible.iter().filter(|v| **v).count() as f64;
        let mut matches: BTreeMap<usize, Match> = BTreeMap::new();
        let query = words(
            positive(input["query"].as_str().unwrap_or("")),
            MAX_QUERY_CHARS,
        );
        for term in query {
            let mut candidates = BTreeSet::new();
            if self
                .postings
                .get(&term)
                .is_some_and(|list| list.iter().any(|p| visible[p.index]))
            {
                candidates.insert((term.clone(), false));
            } else {
                let mut forms = vec![term.clone()];
                if term.len() >= 7 && term.ends_with('t') {
                    forms.push(term[..term.len() - 1].to_owned());
                }
                if term.len() >= 7 && term.ends_with('e') {
                    forms.push(format!("{term}n"));
                }
                for form in forms {
                    if self.postings.contains_key(&form) {
                        candidates.insert((form.clone(), true));
                    }
                    for (offset, _) in form.char_indices().skip(3) {
                        let suffix = &form[offset..];
                        if suffix.chars().count() >= 6 && self.postings.contains_key(suffix) {
                            candidates.insert((suffix.to_owned(), true));
                        }
                    }
                }
            }
            for (candidate, fuzzy) in candidates {
                let list = &self.postings[&candidate];
                let allowed = list.iter().filter(|p| visible[p.index]);
                let frequency = allowed.clone().count();
                let idf = 1.0 + ((count + 1.0) / (frequency as f64 + 1.0)).ln();
                for p in allowed {
                    let row = matches.entry(p.index).or_default();
                    row.score += f64::from(p.weight) * idf * if fuzzy { 0.5 } else { 1.0 };
                    if fuzzy {
                        row.fuzzy = true;
                    } else {
                        row.hits += 1;
                        row.rare_hits += usize::from(frequency <= (count as usize / 20).max(2));
                        row.corroborated |= p.corroborates;
                    }
                }
            }
        }
        let mut scored: Vec<_> = matches.into_iter().collect();
        scored.sort_by(|a, b| b.1.score.total_cmp(&a.1.score).then(a.0.cmp(&b.0)));
        let decisive = scored.len() < 2 || scored[1].1.score < scored[0].1.score * 0.72;
        Value::Array(
            scored
                .into_iter()
                .enumerate()
                .map(|(n, (index, row))| {
                    let strong = n == 0 && decisive && row.hits >= 2 && row.corroborated && !row.fuzzy;
                    json!({"index":index, "score":row.score, "strong":strong, "hits":row.hits, "corroborated":row.corroborated, "rareHits":row.rare_hits})
                })
                .collect(),
        )
    }
}

pub fn run(input: Value) -> Value {
    let id = input["id"].as_u64().unwrap();
    CACHE.with_borrow_mut(|cache| {
        let pos = cache.iter().position(|(key, _)| *key == id);
        match input["action"].as_str().unwrap() {
            "drop" => {
                if let Some(pos) = pos {
                    cache.remove(pos);
                }
                json!(true)
            }
            "put" => {
                let entries = Index::build(input["entries"].as_array().unwrap());
                if let Some(pos) = pos {
                    cache.remove(pos);
                }
                if cache.len() >= 16 {
                    cache.pop_front();
                }
                cache.push_back((id, entries));
                json!(true)
            }
            "rank" => {
                let Some(pos) = pos else {
                    return Value::Null;
                };
                let item = cache.remove(pos).unwrap();
                let result = item.1.rank(&input);
                cache.push_back(item);
                result
            }
            _ => panic!("unknown rosetta action"),
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn call(action: Value) -> Value {
        run(action)
    }
    #[test]
    fn lifecycle_visibility_and_multilingual_ranking() {
        assert_eq!(
            call(json!({"action":"put","id":10001,"entries":[
                {"name":"file-review","description":"Review source files and security","body":""},
                {"name":"file-review","description":"Review source files and security","body":""},
                {"name":"calendar","description":"Manage meetings","body":""}
            ]})),
            json!(true)
        );
        let both = call(
            json!({"action":"rank","id":10001,"query":"rever ficheiros seguranca","visible":[0,1]}),
        );
        assert_eq!(both.as_array().unwrap().len(), 2);
        assert_eq!(both[0]["strong"], false);
        let one = call(
            json!({"action":"rank","id":10001,"query":"rever ficheiros seguranca","visible":[0,2]}),
        );
        assert_eq!(one[0]["index"], 0);
        assert_eq!(one[0]["strong"], true);
        assert_eq!(call(json!({"action":"drop","id":10001})), json!(true));
        assert_eq!(
            call(json!({"action":"rank","id":10001,"query":"file","visible":[0]})),
            Value::Null
        );
    }
    #[test]
    fn meeting_terms_match_in_each_direction() {
        let terms = [
            "meeting",
            "meetings",
            "reunião",
            "reuniões",
            "Besprechung",
            "Besprechungen",
        ];
        let entries = terms
            .iter()
            .enumerate()
            .map(|(i, term)| json!({"name":format!("sample-{i}"), "description":term, "body":""}))
            .collect::<Vec<_>>();
        assert_eq!(
            call(json!({"action":"put","id":10030,"entries":entries})),
            json!(true)
        );
        for query in terms {
            let hits =
                call(json!({"action":"rank","id":10030,"query":query,"visible":[0,1,2,3,4,5]}));
            assert_eq!(hits.as_array().unwrap().len(), terms.len(), "{query}");
        }
        assert_eq!(call(json!({"action":"drop","id":10030})), json!(true));
    }
    #[test]
    fn excludes_frontmatter_fences_and_negative_text() {
        call(
            json!({"action":"put","id":10002,"entries":[{"name":"garden-tools","description":"Grow flowers. Do not use for database security", "body":"---\nsecret: magic\n---\n```\n## Hidden Database\n```\n## Use When\nGrow healthy roses\nNever use for payroll\n## Examples\n```\n## Secret Payroll\n```"}]}),
        );
        for query in ["database security", "hidden magic", "secret payroll"] {
            assert_eq!(
                call(json!({"action":"rank","id":10002,"query":query,"visible":[0]})),
                json!([])
            );
        }
        let result =
            call(json!({"action":"rank","id":10002,"query":"healthy roses","visible":[0]}));
        assert_eq!(result[0]["strong"], true);
    }
    #[test]
    fn title_only_is_weak_and_order_is_stable() {
        call(
            json!({"action":"put","id":10003,"entries":[{"name":"blue-orchid","description":"Flowers", "body":""},{"name":"blue-orchid","description":"Plants", "body":""}]}),
        );
        let result =
            call(json!({"action":"rank","id":10003,"query":"blue orchid","visible":[1,0,1,999]}));
        assert_eq!(result.as_array().unwrap().len(), 2);
        assert_eq!(result[0]["index"], 0);
        assert_eq!(result[0]["strong"], false);
    }
    #[test]
    fn ranking_reports_distinct_visible_evidence() {
        call(json!({"action":"put","id":10004,"entries":[
            {"name":"orchid-care","description":"healthy orchid garden", "aliases":"rare bloom"},
            {"name":"lily-care","description":"healthy lily garden", "aliases":"rare"},
            {"name":"rose-care","description":"healthy rose garden", "aliases":"rare"},
            {"name":"tulip-care","description":"healthy tulip garden", "aliases":"rare"}
        ]}));
        let result = call(
            json!({"action":"rank","id":10004,"query":"healthy healthy orchid bloom", "visible":[0,1]}),
        );
        assert_eq!(result[0]["hits"], 3);
        assert_eq!(result[0]["rareHits"], 3);
        assert_eq!(result[0]["corroborated"], true);
        let scoped = call(
            json!({"action":"rank","id":10004,"query":"healthy healthy orchid bloom", "visible":[0,1,2,3]}),
        );
        assert_eq!(scoped[0]["hits"], 3);
        assert_eq!(scoped[0]["rareHits"], 2);
    }
    #[test]
    fn german_compounds_and_inflections_recall_related_evidence() {
        call(json!({"action":"put","id":10005,"entries":[
            {"name":"records","description":"Review insurance export", "aliases":"daten export"},
            {"name":"study","description":"Review interview participation", "aliases":"widerruf teilnehmenden interview"},
            {"name":"garden","description":"Maintain plants", "aliases":"blumen"},
            {"name":"hidden","description":"Versicherungsdatenexport", "aliases":""}
        ]}));
        let compound = call(
            json!({"action":"rank","id":10005,"query":"Versicherungsdatenexport", "visible":[0,1,2]}),
        );
        assert_eq!(compound[0]["index"], 0);
        let inflected = call(
            json!({"action":"rank","id":10005,"query":"teilnehmende widerruft Studieninterviews", "visible":[0,1,2]}),
        );
        assert_eq!(inflected[0]["index"], 1);
        assert_eq!(inflected[0]["strong"], false);
    }
    #[test]
    fn lru_evicts_and_refreshes() {
        for id in 20000..20016 {
            call(json!({"action":"put","id":id,"entries":[]}));
        }
        call(json!({"action":"rank","id":20000,"query":"x","visible":[]}));
        call(json!({"action":"put","id":20016,"entries":[]}));
        assert_eq!(
            call(json!({"action":"rank","id":20001,"query":"x","visible":[]})),
            Value::Null
        );
        assert_eq!(
            call(json!({"action":"rank","id":20000,"query":"x","visible":[]})),
            json!([])
        );
    }
}
