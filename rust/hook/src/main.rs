use ring::hmac;
use serde_json::{Value, json};
use std::{
    fs::OpenOptions,
    io::{self, Read, Write},
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    process::{Command, Stdio},
    time::Duration,
};
fn node_fallback(buf: &[u8], node: &str, script: &str) -> Option<String> {
    let mut child = Command::new(node)
        .arg(script)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .ok()?;
    child.stdin.take()?.write_all(buf).ok()?;
    let output = child.wait_with_output().ok()?;
    if !output.status.success() {
        return None;
    }
    if output.stdout.is_empty() {
        return Some(String::new());
    }
    let output: Value = serde_json::from_slice(&output.stdout).ok()?;
    output["hookSpecificOutput"]["additionalContext"]
        .as_str()
        .map(String::from)
}
fn run(port: u16, file: &str, node: &str, script: &str) -> Option<String> {
    let mut buf = Vec::new();
    io::stdin().take(262145).read_to_end(&mut buf).ok()?;
    if buf.len() > 262144 {
        return None;
    }
    let input: Value = match serde_json::from_slice(&buf) {
        Ok(input) => input,
        Err(_) => return node_fallback(&buf, node, script),
    };
    let prompt = input.get("prompt")?.as_str()?.trim_matches(js_whitespace);
    let units: Vec<_> = prompt.encode_utf16().collect();
    if units.len() > 4000 && (0xd800..=0xdbff).contains(&units[3999]) {
        return node_fallback(&buf, node, script);
    }
    if prompt.is_empty() {
        return None;
    }
    if regex::Regex::new(r"(?i-u:\[\$[a-z0-9._:-]+\])\([^\r\n)]*/(?i-u:SKILL\.md)\)")
        .ok()?
        .is_match(prompt)
    {
        return Some(String::new());
    }
    let f = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(file)
        .ok()?;
    let m = f.metadata().ok()?;
    if !m.is_file()
        || m.uid() != unsafe { libc::getuid() }
        || m.mode() & 0o777 != 0o600
        || m.len() > 128
    {
        return None;
    }
    let mut k = String::new();
    f.take(129).read_to_string(&mut k).ok()?;
    let token = k.trim_matches(js_whitespace);
    if k.len() > 128
        || token.len() != 64
        || !token
            .bytes()
            .all(|c| c.is_ascii_digit() || matches!(c, b'a'..=b'f'))
    {
        return None;
    }
    let slice =
        |s: &str, n: usize| String::from_utf16_lossy(&s.encode_utf16().take(n).collect::<Vec<_>>());
    let mut params = json!({"message":slice(prompt,4000),"trigger":"user","preload":"auto"});
    add_scope(&mut params, &input, token);
    let client = reqwest::blocking::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(8))
        .build()
        .ok()?;
    let res = client
        .post(format!("http://127.0.0.1:{port}/mcp"))
        .bearer_auth(token)
        .header("content-type", "application/json")
        .body(
            json!({"jsonrpc":"2.0","id":1,"method":"theangryskills/hint","params":params})
                .to_string(),
        )
        .send()
        .ok()?;
    if !res.status().is_success() {
        return None;
    }
    let reply: Value = serde_json::from_reader(res.take(131072)).ok()?;
    let r = &reply["result"];
    if reply["jsonrpc"] != "2.0"
        || reply["id"] != 1
        || reply.get("error").is_some()
        || r["status"] != "ok"
    {
        return None;
    }
    match r["action"].as_str()? {
        "quiet" if r.get("text")?.is_null() => Some(String::new()),
        "hint" | "search" => r["text"]
            .as_str()
            .filter(|s| !s.trim_matches(js_whitespace).is_empty())
            .map(String::from),
        _ => None,
    }
}
fn add_scope(params: &mut Value, input: &Value, token: &str) {
    let Some(session) = input
        .get("session_id")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty() && s.encode_utf16().count() <= 128)
    else {
        return;
    };
    let ids = ["agent_id", "delegate_id", "context_id"];
    if ids.iter().any(|name| {
        input.get(*name).is_some_and(|v| {
            !v.is_string()
                || v.as_str().is_none_or(|s| {
                    s.trim_matches(js_whitespace).is_empty() || s.encode_utf16().count() > 128
                })
        })
    }) {
        return;
    }
    let epoch = match input.get("context_epoch") {
        None => None,
        Some(v) => match v.as_u64().filter(|n| *n <= 9_007_199_254_740_991) {
            Some(n) => Some(n),
            None => return,
        },
    };
    let key = hmac::Key::new(hmac::HMAC_SHA256, token.as_bytes());
    let sign = |s: &str| hex::encode(hmac::sign(&key, s.as_bytes()).as_ref());
    params["session_id"] = json!(sign(session));
    let agent = input.get("agent_id").and_then(Value::as_str);
    let delegate = input.get("delegate_id").and_then(Value::as_str);
    if agent.is_some() || delegate.is_some() {
        let pair = json!([agent, delegate]).to_string();
        params["delegate_id"] = json!(sign(&json!(["delegate", pair]).to_string()));
    }
    let context = input.get("context_id").and_then(Value::as_str);
    let context = match epoch {
        Some(epoch) => Some(json!([context, epoch]).to_string()),
        None => context.map(str::to_owned),
    };
    if let Some(context) = context {
        params["context_id"] = json!(sign(&json!(["context", context]).to_string()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scopes_are_separate_and_invalid_context_does_not_deduplicate() {
        let make = |v: Value| {
            let mut p = json!({});
            add_scope(&mut p, &v, "test-token");
            p
        };
        let first =
            make(json!({"session_id":"s","agent_id":"a","delegate_id":"d","context_id":"c"}));
        assert_eq!(
            first["session_id"],
            "39d30e423505c1ac445471e1be56875174fbe7d985ae512bab21d5525f14d684"
        );
        assert_eq!(
            first["delegate_id"],
            "a82cb71abe943c86f8db1862f5246d858a6677e4cb28f6d1e22e8ccaab1f1d27"
        );
        assert_eq!(
            first["context_id"],
            "1d697c112e6146df08d069b665bd2bd1aa3578f9147a8ede6482cadc3d88f518"
        );
        assert_ne!(
            first["delegate_id"],
            make(json!({"session_id":"s","agent_id":"b","delegate_id":"d","context_id":"c"}))["delegate_id"]
        );
        assert_ne!(
            first["context_id"],
            make(json!({"session_id":"s","agent_id":"a","delegate_id":"d","context_id":"other"}))["context_id"]
        );
        assert_ne!(
            first["session_id"],
            make(json!({"session_id":"other","agent_id":"a","delegate_id":"d","context_id":"c"}))["session_id"]
        );
        for invalid in [
            json!({"session_id":"s","context_id":" "}),
            json!({"session_id":"s","agent_id":null}),
            json!({"session_id":"s","delegate_id":7}),
            json!({"session_id":"x".repeat(129)}),
        ] {
            assert_eq!(make(invalid), json!({}));
        }
        let epoch = make(json!({"session_id":"s","context_epoch":0}));
        assert!(epoch["context_id"].is_string());
        assert_ne!(
            epoch["context_id"],
            make(json!({"session_id":"s","context_epoch":1}))["context_id"]
        );
        assert_ne!(
            epoch["context_id"],
            make(json!({"session_id":"s","context_id":"c","context_epoch":0}))["context_id"]
        );
        assert_eq!(
            make(json!({"session_id":"s","context_epoch":-1})),
            json!({})
        );
        assert_eq!(
            make(json!({"session_id":"s","context_epoch":null})),
            json!({})
        );
        assert_eq!(make(json!({"agent_id":"a"})), json!({}));
    }
}

fn js_whitespace(c: char) -> bool {
    matches!(c, '\u{0009}'..='\u{000d}' | '\u{0020}' | '\u{00a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}
fn main() {
    let args: Vec<_> = std::env::args().collect();
    let [_, port, file, reminder, node, script] = args.as_slice() else {
        std::process::exit(2)
    };
    let (send, receive) = std::sync::mpsc::channel();
    let file = file.to_owned();
    let node = node.to_owned();
    let script = script.to_owned();
    let port = port.parse::<u16>().ok().filter(|x| *x > 0);
    std::thread::spawn(move || {
        let _ = send.send(port.and_then(|p| run(p, &file, &node, &script)));
    });
    let text = receive
        .recv_timeout(Duration::from_secs(9))
        .ok()
        .flatten()
        .unwrap_or_else(|| reminder.clone());
    if !text.is_empty() {
        println!(
            "{}",
            json!({"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":text}})
        )
    }
}
