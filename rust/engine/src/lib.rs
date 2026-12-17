mod cache;
mod decision;
mod index;
mod search;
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
