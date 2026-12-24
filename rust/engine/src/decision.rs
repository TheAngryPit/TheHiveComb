use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

fn pairs(v: &Value) -> Vec<(String, f64)> {
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(|p| Some((p.get(0)?.as_str()?.to_owned(), p.get(1)?.as_f64()?)))
        .collect()
}
fn round(n: f64) -> f64 {
    (n * 1000.0 + 0.5).floor() / 1000.0
}

fn direct_shortlist(postings: &[Value], limit: usize) -> Option<Value> {
    let mut largest = postings.first()?.as_array()?;
    let mut total = 0usize;
    for posting in postings {
        let row = posting.as_array()?;
        total = total.checked_add(row.len())?;
        if row.len() > largest.len() {
            largest = row;
        }
    }
    let cutoff_tie = largest.len() > limit && total - largest.len() < limit;
    if limit == 0 || largest.is_empty() || (postings.len() > 1 && !cutoff_tie) {
        return None;
    }
    let mut previous = None;
    for index in largest {
        let id = usize::try_from(index.as_u64()?).ok()?;
        if previous.is_some_and(|last| last >= id) {
            return None;
        }
        previous = Some(id);
    }
    if cutoff_tie {
        return Some(json!({"indices":[],"why":"ambiguous_shortlist"}));
    }
    Some(json!({"indices":largest,"why":null}))
}

pub fn run(op: &str, input: Value) -> Value {
    match op {
        "decision" => {
            let a = input[0].as_object().unwrap();
            let b = input[1].as_object().unwrap();
            let valid_vote =
                |value: &Value| value.as_f64().is_some_and(|n| (0.0..=1.0).contains(&n));
            if !a.values().chain(b.values()).all(valid_vote)
                || (!input[3].is_null() && !valid_vote(&input[3]))
            {
                return json!({"skill":null,"why":"incomplete_answer","p_fit":null,"p_pick":0});
            }
            let score = |n: &str| {
                (a.get(n).and_then(Value::as_f64).unwrap_or(0.0)
                    + b.get(n).and_then(Value::as_f64).unwrap_or(0.0))
                    / 2.0
            };
            let mut names: Vec<String> = input[2]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect();
            let fit = input[3].as_f64();
            let allowed = input[4].as_array().map(|x| {
                x.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect::<Vec<_>>()
            });
            if let Some(ref allow) = allowed {
                let allowed_set: HashSet<_> = allow.iter().collect();
                let allowed_top = allow.iter().map(|n| score(n)).fold(0.0_f64, f64::max);
                let outside = names
                    .iter()
                    .filter(|n| !allowed_set.contains(n))
                    .map(|n| score(n))
                    .fold(0.0_f64, f64::max);
                if outside > allowed_top {
                    return json!({"skill":null,"why":"incomplete_answer","p_fit":fit.map(round),"p_pick":round(outside)});
                }
                names = allow
                    .iter()
                    .filter(|n| a.contains_key(*n) || b.contains_key(*n))
                    .cloned()
                    .collect();
            }
            let mut top = None;
            let mut pick = 0.0;
            for name in &names {
                let value = score(name);
                if top.is_none() || value > pick {
                    top = Some(name);
                    pick = value;
                }
            }
            let why = if top.is_none() || fit.is_none() {
                "incomplete_answer"
            } else if fit.unwrap() < 0.3 {
                "no_fit"
            } else if fit.unwrap() < 0.7 {
                "undecided_fit"
            } else if pick < 0.7 {
                "undecided_pick"
            } else {
                "preload"
            };
            json!({"skill": if why == "preload" { top } else { None }, "why":why,"p_fit":fit.map(round),"p_pick":round(pick)})
        }
        "rejection" => {
            let fit = input["fit"].as_f64();
            let candidates: Vec<_> = input["candidates"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect();
            let valid = ["a", "b"].iter().all(|k| {
                let p = pairs(&input[*k]);
                let map: HashMap<_, _> = p.iter().map(|(n, v)| (n.as_str(), *v)).collect();
                input[*k].as_array().is_some_and(|raw| raw.len() == p.len())
                    && p.len() == candidates.len()
                    && candidates
                        .iter()
                        .all(|n| map.get(n).is_some_and(|p| *p >= 0.0 && *p <= 1.0))
            });
            json!(fit.is_some_and(|f| f >= 0.0 && f < 0.3) && valid)
        }
        "shortlist" => {
            let limit = input["limit"].as_u64().unwrap() as usize;
            let mut ranked: Vec<(usize, usize)> = if let Some(postings) = input["postings"].as_array() {
                if let Some(result) = direct_shortlist(postings, limit) {
                    return result;
                }
                let mut counts = HashMap::new();
                for row in postings {
                    for index in row.as_array().unwrap() {
                        *counts.entry(index.as_u64().unwrap() as usize).or_insert(0) += 1;
                    }
                }
                counts.into_iter().collect()
            } else {
                let query: HashSet<_> = input["query"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .collect();
                input["metadata"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .enumerate()
                    .map(|(i, row)| {
                        let m: HashSet<_> = row
                            .as_array()
                            .into_iter()
                            .flatten()
                            .filter_map(Value::as_str)
                            .collect();
                        (i, query.intersection(&m).count())
                    })
                    .filter(|r| r.1 > 0)
                    .collect()
            };
            ranked.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
            let why = if ranked.is_empty() {
                Some("no_shortlist_match")
            } else if ranked.len() > limit && ranked[limit - 1].1 == ranked[limit].1 {
                Some("ambiguous_shortlist")
            } else {
                None
            };
            json!({"indices": if why.is_some() { vec![] } else { ranked.iter().take(limit).map(|r| r.0).collect::<Vec<_>>() }, "why":why})
        }
        _ => Value::Null,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shortlist_cutoff_requires_a_strict_bound_and_unique_positions() {
        for (rows, limit, expected) in [
            (json!([[0], [0,1,2,3], [2]]), 3, json!({"indices":[],"why":"ambiguous_shortlist"})),
            (json!([[0], [0,1,2,3], [2]]), 2, json!({"indices":[0,2],"why":null})),
            (json!([[0,1,2], [0]]), 2, json!({"indices":[],"why":"ambiguous_shortlist"})),
            (json!([[0,1,2], [0]]), 1, json!({"indices":[0],"why":null})),
            (json!([[2,1,0]]), 3, json!({"indices":[0,1,2],"why":null})),
            (json!([[0,0,1]]), 1, json!({"indices":[0],"why":null})),
            (json!([[0,1,2]]), 3, json!({"indices":[0,1,2],"why":null})),
        ] {
            assert_eq!(run("shortlist", json!({"postings":rows,"limit":limit})), expected);
        }
    }

    #[test]
    fn shortlist_metadata_contract() {
        let metadata = json!([["a", "b", "b"], ["a"], ["b"], ["c"]]);
        for (query, limit, expected) in [
            (
                json!(["a", "b", "a"]),
                3,
                json!({"indices":[0,1,2],"why":null}),
            ),
            (
                json!(["a", "b"]),
                2,
                json!({"indices":[],"why":"ambiguous_shortlist"}),
            ),
            (json!(["a", "b"]), 1, json!({"indices":[0],"why":null})),
            (
                json!(["missing"]),
                2,
                json!({"indices":[],"why":"no_shortlist_match"}),
            ),
        ] {
            assert_eq!(
                run("shortlist", json!({"query":query,"metadata":metadata,"limit":limit})),
                expected
            );
        }
    }

    #[test]
    fn shortlist_postings_match_metadata() {
        let metadata = json!([["a", "b", "b"], ["a"], ["b"], ["c"], []]);
        for (query, postings) in [
            (json!(["a", "b", "a"]), json!([[0, 1], [0, 2]])),
            (json!(["c", "missing"]), json!([[3]])),
            (json!(["missing"]), json!([])),
            (json!([]), json!([])),
        ] {
            for limit in 1..=6 {
                assert_eq!(
                    run("shortlist", json!({"postings":postings,"limit":limit})),
                    run("shortlist", json!({"query":query,"metadata":metadata,"limit":limit}))
                );
            }
        }
    }
}
