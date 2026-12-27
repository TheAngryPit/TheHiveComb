mod cache;
mod decision;
mod index;
mod search;
mod rosetta;
use std::cell::RefCell;

thread_local! {
    static BUFFER: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[unsafe(no_mangle)]
pub extern "C" fn reserve(len: usize) -> *mut u8 {
    BUFFER.with_borrow_mut(|bytes| {
        bytes.resize(len, 0);
        bytes.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn evaluate() -> usize {
    BUFFER.with_borrow_mut(|bytes| {
        let (op, input): (String, serde_json::Value) =
            serde_json::from_slice(bytes).expect("engine input");
        let answer = match op.as_str() {
            "index" => index::run(input),
            "cache" => cache::run(input),
            "search" => search::run(input),
            "rosetta" => rosetta::run(input),
            "decision" | "shortlist" | "rejection" => decision::run(&op, input),
            _ => panic!("unknown engine operation"),
        };
        bytes.clear();
        serde_json::to_writer(&mut *bytes, &answer).expect("engine output");
        bytes.len()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn output() -> *const u8 {
    BUFFER.with_borrow(|bytes| bytes.as_ptr())
}

#[cfg(test)]
mod rosetta_dispatch_test {
    use super::*;
    use serde_json::{json, Value};

    fn evaluate_json(input: Value) -> Value {
        BUFFER.with_borrow_mut(|bytes| *bytes = serde_json::to_vec(&input).unwrap());
        evaluate();
        BUFFER.with_borrow(|bytes| serde_json::from_slice(bytes).unwrap())
    }

    #[test]
    fn public_buffer_dispatch_reaches_rosetta() {
        assert_eq!(evaluate_json(json!(["rosetta", {"action":"put","id":42,"entries":[{"name":"file-review","description":"Review file security","body":""}]}])), json!(true));
        let result = evaluate_json(json!(["rosetta", {"action":"rank","id":42,"query":"rever ficheiros seguranca","visible":[0]}]));
        assert_eq!(result[0]["index"], 0);
        assert_eq!(result[0]["strong"], true);
        assert_eq!(evaluate_json(json!(["rosetta", {"action":"drop","id":42}])), json!(true));
    }
}
