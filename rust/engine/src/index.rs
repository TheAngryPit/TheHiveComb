use serde_json::{Value, json};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet, VecDeque};

type Rows = HashMap<String, Vec<String>>;
type Entry = (HashSet<String>, usize, Vec<String>);
struct Index {
    count: usize,
    entries: HashMap<String, Entry>,
    postings: Rows,
    branches: Rows,
}
thread_local! { static CACHE: RefCell<VecDeque<(u64, Index)>> = const { RefCell::new(VecDeque::new()) }; }

fn strings(value: &Value) -> Vec<String> {
    value
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap().to_owned())
        .collect()
}
fn table(value: &Value) -> Rows {
    value
        .as_array()
        .unwrap()
        .iter()
        .map(|row| {
            let pair = row.as_array().unwrap();
            (pair[0].as_str().unwrap().to_owned(), strings(&pair[1]))
        })
        .collect()
}
fn add(
    rows: &mut Vec<(String, f64)>,
    positions: &mut HashMap<String, usize>,
    key: &str,
    value: f64,
) {
    if let Some(&pos) = positions.get(key) {
        rows[pos].1 += value;
    } else {
        positions.insert(key.to_owned(), rows.len());
        rows.push((key.to_owned(), value));
    }
}
fn sort(rows: &mut [(String, f64)]) {
    rows.sort_by(|a, b| {
        b.1.partial_cmp(&a.1)
            .unwrap()
            .then_with(|| a.0.encode_utf16().cmp(b.0.encode_utf16()))
    });
}
fn rank(index: &Index, input: &Value) -> Value {
    let mut scores = Vec::new();
    let mut score_pos = HashMap::new();
    for term in strings(&input["terms"]) {
        if let Some(matches) = index.postings.get(&term) {
            let weight = ((index.count + 1) as f64 / matches.len() as f64).ln();
            for name in matches {
                let (title, token_count, _) = &index.entries[name];
                let score = weight * (if title.contains(&term) { 2.0 } else { 1.0 })
                    / (10.0 + *token_count as f64).sqrt();
                add(&mut scores, &mut score_pos, name, score);
            }
        }
    }
    let mut routes = Vec::new();
    let mut route_pos = HashMap::new();
    for (name, score) in &scores {
        for path in &index.entries[name].2 {
            add(&mut routes, &mut route_pos, path, *score);
        }
    }
    for (path, total) in &mut routes {
        *total /= (index.branches[path].len() as f64).sqrt();
    }
    sort(&mut routes);
    let requested = input["branchCount"].as_i64().unwrap();
    let length = routes.len() as i64;
    let take = if requested < 0 {
        (length + requested).max(0)
    } else {
        requested.min(length)
    } as usize;
    routes.truncate(take);
    let mut expanded = scores.clone();
    let mut expanded_pos = score_pos;
    for (path, score) in &routes {
        for name in &index.branches[path] {
            add(
                &mut expanded,
                &mut expanded_pos,
                name,
                score / routes.len() as f64,
            );
        }
    }
    sort(&mut scores);
    sort(&mut expanded);
    json!({"direct": scores, "expanded": expanded, "branches": routes})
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
                let mut entries = HashMap::new();
                for row in input["entries"].as_array().unwrap() {
                    entries.insert(
                        row["name"].as_str().unwrap().to_owned(),
                        (
                            strings(&row["title"]).into_iter().collect(),
                            row["tokenCount"].as_u64().unwrap() as usize,
                            strings(&row["paths"]),
                        ),
                    );
                }
                let index = Index {
                    count: entries.len(),
                    entries,
                    postings: table(&input["postings"]),
                    branches: table(&input["branches"]),
                };
                if let Some(pos) = position {
                    cache.remove(pos);
                }
                if cache.len() >= 32 {
                    cache.pop_front();
                }
                cache.push_back((id, index));
                Value::Null
            }
            "rank" => match position {
                Some(pos) => {
                    let item = cache.remove(pos).unwrap();
                    let result = rank(&item.1, &input);
                    cache.push_back(item);
                    result
                }
                None => Value::Null,
            },
            _ => panic!("unknown index action"),
        }
    })
}
