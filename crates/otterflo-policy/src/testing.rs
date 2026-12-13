//! The shared cases (`packages/policy/cases`) with their generators expanded, as
//! `packages/policy/cases.js` expands them (its header lists the generators). Rust strings
//! can't hold a lone surrogate, so `$utf16` is read with `String::from_utf16_lossy`: the U+FFFD
//! the rule makes of one.

use serde_json::{Map, Value, json};

pub fn read_cases(name: &str) -> Value {
    let text = match name {
        "redaction" => include_str!("../../../packages/policy/cases/redaction.json"),
        "credentials" => include_str!("../../../packages/policy/cases/credentials.json"),
        _ => panic!("no cases named {name}"),
    };
    serde_json::from_str(text).unwrap()
}

/// A value for a failure message: its JSON, cut short.
pub fn short(value: &Value) -> String {
    let text = value.to_string();
    if text.chars().count() > 400 {
        format!(
            "{}… ({} bytes)",
            text.chars().take(400).collect::<String>(),
            text.len()
        )
    } else {
        text
    }
}

fn number(value: &Value) -> usize {
    value.as_u64().expect("a count") as usize
}

fn text(value: &Value) -> String {
    match expand(value) {
        Value::String(text) => text,
        other => panic!("not text: {other}"),
    }
}

fn hex(text: &str) -> Vec<u8> {
    (0..text.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(&text[at..at + 2], 16).expect("hex"))
        .collect()
}

/// A bytes case's bytes: `{ "$bytes": [[hex, n], …] }`, or text as UTF-8.
pub fn case_bytes(value: &Value) -> Vec<u8> {
    match value.get("$bytes").and_then(Value::as_array) {
        Some(runs) => runs
            .iter()
            .flat_map(|run| hex(run[0].as_str().expect("hex")).repeat(number(&run[1])))
            .collect(),
        None => text(value).into_bytes(),
    }
}

/// Standard base64, padded.
fn base64(bytes: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let joined = chunk.iter().enumerate().fold(0u32, |all, (i, byte)| {
            all | (u32::from(*byte) << (16 - 8 * i))
        });
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(char::from(
                    LETTERS[((joined >> (18 - 6 * i)) & 63) as usize],
                ));
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// `value` with every generator expanded.
pub fn expand(value: &Value) -> Value {
    match value {
        Value::Array(items) => Value::Array(items.iter().map(expand).collect()),
        Value::Object(object) if object.len() == 1 && object.keys().all(|k| k.starts_with('$')) => {
            let (name, args) = object.iter().next().unwrap();
            let list = args.as_array().map(Vec::as_slice).unwrap_or_default();
            match name.as_str() {
                "$repeat" => json!(text(&list[0]).repeat(number(&list[1]))),
                "$concat" => json!(list.iter().map(text).collect::<String>()),
                "$utf16" => {
                    let units: Vec<u16> = list.iter().map(|unit| number(unit) as u16).collect();
                    json!(String::from_utf16_lossy(&units))
                }
                "$base64" => json!(base64(&case_bytes(args))),
                "$range" => Value::Array((0..number(args)).map(|n| json!(n)).collect()),
                "$fill" => Value::Array(vec![expand(&list[1]); number(&list[0])]),
                "$keys" => {
                    let prefix = list[0].as_str().unwrap();
                    let item = expand(&list[2]);
                    let object: Map<String, Value> = (0..number(&list[1]))
                        .map(|n| (format!("{prefix}{n}"), item.clone()))
                        .collect();
                    Value::Object(object)
                }
                "$entries" => Value::Object(
                    list.iter()
                        .map(|entry| (text(&entry[0]), expand(&entry[1])))
                        .collect(),
                ),
                "$merge" => {
                    let mut merged = Map::new();
                    for part in list {
                        if let Value::Object(part) = expand(part) {
                            merged.extend(part);
                        }
                    }
                    Value::Object(merged)
                }
                "$nest" => {
                    let key = list[1].as_str().unwrap();
                    (0..number(&list[0])).fold(expand(&list[2]), |nested, _| json!({ key: nested }))
                }
                "$nestList" => {
                    (0..number(&list[0])).fold(expand(&list[1]), |nested, _| json!([nested]))
                }
                other => panic!("unknown generator {other}"),
            }
        }
        Value::Object(object) => Value::Object(
            object
                .iter()
                .map(|(key, item)| (key.clone(), expand(item)))
                .collect(),
        ),
        other => other.clone(),
    }
}

#[test]
fn writes_base64_as_node_does() {
    assert_eq!(base64(b""), "");
    assert_eq!(base64(b"x"), "eA==");
    assert_eq!(base64(b"# Notes\n"), "IyBOb3Rlcwo=");
    assert_eq!(base64(b"sk-ant-api03-abc"), "c2stYW50LWFwaTAzLWFiYw==");
}
