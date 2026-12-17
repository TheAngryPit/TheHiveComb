use serde_json::Value;
use std::cell::RefCell;
use std::collections::VecDeque;

struct Entry {
    id: String,
    until: f64,
    result: Value,
}

thread_local! {
    static CACHE: RefCell<VecDeque<Entry>> = const { RefCell::new(VecDeque::new()) };
}

pub fn run(mut input: Value) -> Value {
    let now = input["now"].as_f64().expect("monotonic clock");
    let mut result = input["result"].take();
    let id = input["id"].as_str().expect("decision digest");
    CACHE.with_borrow_mut(|entries| {
        if let Some(ttl) = input["ttl"].as_f64() {
            entries.retain(|entry| entry.until > now && entry.id != id);
            if entries.len() == 128 {
                entries.pop_front();
            }
            result["until"] = (now + ttl).into();
            entries.push_back(Entry {
                id: id.into(),
                until: now + ttl,
                result,
            });
            return Value::Null;
        }
        entries
            .iter()
            .find(|entry| entry.id == id && entry.until > now)
            .map_or(Value::Null, |entry| entry.result.clone())
    })
}
