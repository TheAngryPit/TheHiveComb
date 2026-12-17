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
    if let Some(session) = input
        .get("session_id")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        let key = hmac::Key::new(hmac::HMAC_SHA256, token.as_bytes());
        params["session_id"] = json!(hex::encode(
            hmac::sign(&key, slice(session, 128).as_bytes()).as_ref()
        ));
    }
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
