use serde_json::{Value, json};
use std::cell::RefCell;
use std::collections::{HashMap, VecDeque};
struct Entry {
    tokens: Vec<(String, f64)>,
    tie: usize,
    joined: Option<String>,
}
struct Index {
    total: f64,
    documents: HashMap<String, f64>,
    entries: Vec<Entry>,
}
thread_local! { static CACHE: RefCell<VecDeque<(u64, Index)>> = const { RefCell::new(VecDeque::new()) }; }
fn pairs(value: &Value) -> Vec<(String, f64)> {
    value
        .as_array()
        .unwrap()
        .iter()
        .map(|v| (v[0].as_str().unwrap().to_owned(), v[1].as_f64().unwrap()))
        .collect()
}
fn variants<'a>(word: &str, documents: &'a HashMap<String, f64>) -> Vec<&'a str> {
    let mut matches = Vec::new();
    if !(8..=96).contains(&word.len()) || !word.chars().all(char::is_alphabetic) {
        return matches;
    }
    let mut consider = |part: &str| {
        if !ACTIONS.contains(&part) && let Some((key, _)) = documents.get_key_value(part) {
            matches.push(key.as_str());
        }
    };
    if let Some(stem) = word.strip_suffix("ung") {
        consider(&format!("{stem}en"));
    }
    let len = word.chars().count();
    for (n, (i, _)) in word.char_indices().enumerate().skip(5) {
        if len - n < 5 {
            break;
        }
        if n >= 7 {
            consider(&word[..i]);
        }
        if len - n >= 7 {
            consider(&word[i..]);
        }
    }
    matches
}

fn is_software_term(word: &str) -> bool {
    matches!(word, "bug" | "bugs" | "app" | "software" | "debugging" | "troubleshooting")
}

const ACTIONS: [&str; 3] = ["diagnose", "analyse", "behebung"];

fn action_compound(word: &str) -> Option<(&str, &str)> {
    ACTIONS.into_iter()
        .find_map(|head| {
            let stem = word.strip_suffix(head)?;
            (stem.chars().count() == 6 && stem.chars().all(char::is_alphabetic))
                .then_some((word, stem))
        })
}

fn supports_compound(entry: &Entry, stems: &[(&str, &str)], single_word: bool) -> bool {
    let tokens = &entry.tokens;
    (single_word
        || tokens
            .iter()
            .any(|(token, weight)| *weight != 0.0 && is_software_term(token)))
        && stems.iter().any(|(word, stem)| {
            tokens
                .iter()
                .any(|(token, weight)| token == *stem && *weight != 0.0)
                && tokens.iter().any(|(token, weight)| {
                    *weight != 0.0
                        && token.as_str() != *word
                        && token.len() > stem.len()
                        && token.starts_with(*stem)
                })
        })
}

pub fn run(input: Value) -> Value {
    let id = input["id"].as_u64().unwrap();
    CACHE.with_borrow_mut(|cache| {
        let position = cache.iter().position(|(key, _)| *key == id);
        match input["action"].as_str().unwrap() {
            "drop" => {
                if let Some(pos) = position {
                    cache.remove(pos);
                }
                Value::Null
            }
            "put" => {
                let entries = input["entries"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|entry| Entry {
                        tokens: pairs(&entry["tokens"]),
                        joined: entry["joined"].as_str().map(str::to_owned),
                        tie: entry["tie"].as_u64().unwrap() as usize,
                    })
                    .collect();
                let index = Index {
                    total: input["total"].as_f64().unwrap(),
                    documents: pairs(&input["documents"]).into_iter().collect(),
                    entries,
                };
                if let Some(pos) = position {
                    cache.remove(pos);
                }
                if cache.len() >= 16 {
                    cache.pop_front();
                }
                cache.push_back((id, index));
                Value::Null
            }
            "rank" => match position {
                None => Value::Null,
                Some(pos) => {
                    let item = cache.remove(pos).unwrap();
                    let index = &item.1;
                    let visible = input["visible"].as_array().unwrap();
                    let mut scoped = HashMap::new();
                    let (documents, total) = if input["scope_statistics"] == true && visible.len() != index.entries.len() {
                        for row in visible {
                            let entry = &index.entries[row[0].as_u64().unwrap() as usize];
                            for (word, _) in &entry.tokens {
                                *scoped.entry(word.clone()).or_insert(0.0) += 1.0;
                            }
                        }
                        (&scoped, visible.len() as f64)
                    } else {
                        (&index.documents, index.total)
                    };
                    let words: Vec<_> = input["words"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .map(|w| {
                            let word = w.as_str().unwrap();
                            let idf = (1.0
                                + total
                                    / (1.0 + documents.get(word).copied().unwrap_or(0.0)))
                            .ln();
                            (
                                word,
                                idf,
                                word.encode_utf16().count() >= 3,
                                variants(word, documents),
                            )
                        })
                        .collect();
                    let mut scored = Vec::new();
                    let mut direct = false;
                    let mut partial = false;
                    for row in visible {
                        let i = row[0].as_u64().unwrap() as usize;
                        let entry = &index.entries[i];
                        let mut score = 0.0;
                        for (word, idf, prefix, parts) in &words {
                            if let Some((token, weight)) = entry
                                .tokens
                                .iter()
                                .find(|(token, weight)| token == *word && *weight != 0.0)
                            {
                                score += weight * idf;
                                if !token.starts_with(['~', '@']) {
                                    direct = true;
                                }
                                continue;
                            }
                            if *prefix {
                                if let Some((token, weight)) = entry
                                    .tokens
                                    .iter()
                                    .find(|(token, _)| token.starts_with(*word))
                                {
                                    score += weight * idf * 0.4;
                                    if *weight != 0.0 && !token.starts_with(['~', '@']) {
                                        direct = true;
                                    }
                                    continue;
                                }
                            }
                            if !parts.is_empty()
                                && entry
                                    .tokens
                                    .iter()
                                    .any(|(token, _)| parts.contains(&token.as_str()))
                            {
                                score += idf * 0.25;
                                partial = true;
                            }
                        }
                        if score > 0.0 {
                            let usage = row[1].as_f64().unwrap_or_else(|| {
                                if row[1].as_str() == Some("Infinity") {
                                    f64::INFINITY
                                } else {
                                    0.0
                                }
                            });
                            if usage > 0.0 {
                                score *= 1.0 + 0.15 * (usage / (usage + 3.0));
                            }
                            scored.push((i, score));
                        }
                    }
                    let mut recovered = Vec::new();
                    if !direct {
                        for row in visible {
                            let i = row[0].as_u64().unwrap() as usize;
                            if let Some(joined) = &index.entries[i].joined
                                && words.iter().any(|(word, ..)| *word == joined)
                            {
                                recovered.push((i, 0.25));
                            }
                        }
                    }
                    if !direct && !partial && recovered.is_empty() {
                        let stems: Vec<_> = words
                            .iter()
                            .filter_map(|(word, ..)| action_compound(word))
                            .collect();
                        let single_word = words.len() == 1;
                        if !stems.is_empty()
                            && (single_word || words.iter().any(|(word, ..)| is_software_term(word)))
                        {
                            for row in visible {
                                let i = row[0].as_u64().unwrap() as usize;
                                if supports_compound(&index.entries[i], &stems, single_word) {
                                    recovered.push((i, 0.25));
                                }
                            }
                        }
                    }
                    if !recovered.is_empty() {
                        scored = recovered;
                    }
                    if scored.iter().all(|(_, score)| !score.is_nan()) {
                        scored.sort_by(|a, b| {
                            b.1.partial_cmp(&a.1)
                                .unwrap()
                                .then_with(|| index.entries[a.0].tie.cmp(&index.entries[b.0].tie))
                        });
                    }
                    let result = json!(scored);
                    cache.push_back(item);
                    result
                }
            },
            _ => panic!("unknown search action"),
        }
    })
}
