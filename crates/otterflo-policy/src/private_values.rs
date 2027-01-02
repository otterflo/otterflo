//! What is in a private file (contracts/desktop.md, "Private files"): the names of its keys, for
//! people to see, and its values, for a [`crate::Mask`] over everything a run sends. Read on the
//! person's own computer only: the values never leave it.

use serde_json::Value;

use crate::mask::MIN_VALUE_CHARS;
use crate::private_files::{PrivateKind, private_kind};
use crate::redact::names_secret;

/// The most lines of a file that are read for its keys.
const MAX_LINES: usize = 20_000;
/// A value this long that mixes letters and digits is taken for a key, whatever its name says.
const RANDOM_CHARS: usize = 20;

/// One `KEY=value` of a file.
#[derive(Clone, PartialEq, Eq)]
struct Entry {
    key: String,
    value: String,
}

/// The names of a file's keys, in its order, each once: an `.env`'s variables, a JSON file's
/// top-level names. Never a value. Empty for a certificate and for what can't be read as either.
pub fn key_names(path: &str, text: &str) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    let mut add = |name: String| {
        if !name.is_empty() && !names.contains(&name) {
            names.push(name);
        }
    };
    match private_kind(path) {
        Some(PrivateKind::Certificate) => {}
        Some(PrivateKind::SignIn) => {}
        _ if path.to_ascii_lowercase().ends_with(".json") => {
            if let Ok(Value::Object(map)) = serde_json::from_str(text) {
                map.into_iter().for_each(|(key, _)| add(key));
            }
        }
        _ => entries(text).into_iter().for_each(|entry| add(entry.key)),
    }
    names
}

/// The values worth hiding in a file, as (name, value): those under a name that says so, those
/// that look made by a machine, a password in an address, and every line of a certificate or
/// private key. Settings such as `PORT=3000` aren't, and neither is a value too short to hide
/// without hiding ordinary words with it.
pub fn secret_values(path: &str, text: &str) -> Vec<(String, String)> {
    let mut found: Vec<(String, String)> = Vec::new();
    let file = path.rsplit('/').next().unwrap_or(path);
    if text.contains("-----BEGIN ") {
        pem_lines(text, |line| {
            found.push((file.to_string(), line.to_string()))
        });
        if private_kind(path) == Some(PrivateKind::Certificate) {
            return found;
        }
    }
    if let Ok(json @ (Value::Object(_) | Value::Array(_))) = serde_json::from_str::<Value>(text) {
        in_json(&json, file, &mut |name, value| {
            keep(name, value, &mut found)
        });
        return found;
    }
    if private_kind(path) == Some(PrivateKind::SignIn) {
        sign_ins(file, text, &mut found);
        return found;
    }
    for entry in entries(text) {
        keep(&entry.key, &entry.value, &mut found);
    }
    found
}

fn keep(name: &str, value: &str, found: &mut Vec<(String, String)>) {
    let value = value.trim();
    // `${OTHER}` and `<your key>` stand for a value: they are none.
    if value.starts_with("${") || value.starts_with('<') {
        return;
    }
    if let Some(password) = password_in(value) {
        push(name, value, found);
        if looks_random(password, MIN_VALUE_CHARS) {
            push(name, password, found);
        }
        return;
    }
    let hidden = value.contains("PRIVATE KEY-----")
        || (names_secret(name) && !ordinary_word(value))
        || looks_random(value, RANDOM_CHARS);
    if hidden {
        push(name, value, found);
    }
}

fn push(name: &str, value: &str, found: &mut Vec<(String, String)>) {
    if value.chars().count() >= MIN_VALUE_CHARS && !found.iter().any(|(_, known)| known == value) {
        found.push((name.to_string(), value.to_string()));
    }
}

/// A short word in small letters, such as `development` or `postgres`: a stand-in someone typed,
/// not a key, and hiding it would hide the word everywhere.
fn ordinary_word(value: &str) -> bool {
    value.chars().count() <= 12 && value.chars().all(|c| c.is_ascii_lowercase())
}

/// Whether text of at least `min` characters looks made by a machine: letters and digits, no
/// spaces, and nothing of a path, an address or a date.
fn looks_random(value: &str, min: usize) -> bool {
    let count = |test: fn(&char) -> bool| value.chars().filter(test).count();
    value.chars().count() >= min
        && !value.contains(char::is_whitespace)
        && !value.contains("://")
        && !value.starts_with(['/', '.', '~', '@'])
        && count(char::is_ascii_digit) >= 2
        && count(char::is_ascii_alphabetic) >= 2
        // Most of it: `some-package-name-v2.0.1` and `2026-12-31T10:00:00.000Z` have few of one.
        && value.split(['-', '.', '_', '/', ':']).any(|part| {
            let digits = part.chars().filter(char::is_ascii_digit).count();
            part.chars().count() >= 8 && digits >= 1 && digits < part.chars().count()
        })
}

/// The password in `scheme://user:password@host/…`.
fn password_in(value: &str) -> Option<&str> {
    let (_, rest) = value.split_once("://")?;
    let authority = rest.split(['/', '?', '#']).next()?;
    let (user, _) = authority.rsplit_once('@')?;
    let (_, password) = user.split_once(':')?;
    (!password.is_empty()).then_some(password)
}

/// Each line of the base64 between `-----BEGIN` and `-----END`.
fn pem_lines(text: &str, mut each: impl FnMut(&str)) {
    let mut inside = false;
    // A JSON file has them as `\n` in one line.
    let text = text.replace("\\n", "\n");
    for line in text
        .lines()
        .map(|line| line.trim().trim_matches(['"', '\'', ',']))
    {
        if line.contains("-----BEGIN ") {
            // A public certificate is no secret, and hiding it hides nothing worth it.
            inside = !line.contains("BEGIN CERTIFICATE") && !line.contains("BEGIN PUBLIC");
        } else if line.contains("-----END ") {
            inside = false;
        } else if inside && line.len() >= MIN_VALUE_CHARS && !line.contains(':') {
            each(line);
        }
    }
}

fn in_json(value: &Value, name: &str, each: &mut impl FnMut(&str, &str)) {
    match value {
        Value::String(text) => each(name, text),
        Value::Array(items) => items.iter().for_each(|item| in_json(item, name, each)),
        Value::Object(map) => map.iter().for_each(|(key, item)| in_json(item, key, each)),
        _ => {}
    }
}

/// `//registry.npmjs.org/:_authToken=…`, `password = …`, `machine … password …` and
/// `https://user:token@host`.
fn sign_ins(file: &str, text: &str, found: &mut Vec<(String, String)>) {
    let words = ["_authtoken", "_auth", "_password", "password", "token"];
    for line in text
        .lines()
        .take(MAX_LINES)
        .map(str::trim)
        .filter(|line| !line.starts_with(['#', ';']))
    {
        if let Some(password) = password_in(line) {
            push(file, password, found);
            continue;
        }
        if let Some((key, value)) = line.split_once('=') {
            let key = key
                .trim()
                .rsplit(':')
                .next()
                .unwrap_or(key)
                .to_ascii_lowercase();
            let value = value.trim().trim_matches(['"', '\'']);
            if words.contains(&key.trim()) && !value.starts_with("${") {
                push(file, value, found);
            }
            continue;
        }
        let parts: Vec<&str> = line.split_whitespace().collect();
        for pair in parts.windows(2) {
            if pair[0].eq_ignore_ascii_case("password") {
                push(file, pair[1], found);
            }
        }
    }
}

/// The `KEY=value` and `key: value` lines of a file, as dotenv, INI, YAML and tfvars write them:
/// `export` and comments left out, quotes taken off, a quoted value over several lines whole.
fn entries(text: &str) -> Vec<Entry> {
    let mut found = Vec::new();
    let mut lines = text.lines().take(MAX_LINES);
    while let Some(line) = lines.next() {
        let line = line.trim();
        let line = line.strip_prefix("export ").unwrap_or(line).trim_start();
        if line.starts_with(['#', ';', '[']) || line.starts_with("//") {
            continue;
        }
        let Some(at) = line.find(['=', ':']) else {
            continue;
        };
        let key = line[..at]
            .trim()
            .trim_start_matches("- ")
            .trim_matches(['"', '\'']);
        let good = !key.is_empty()
            && key
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'));
        if !good {
            continue;
        }
        let rest = line[at + 1..].trim_start();
        let value = match rest.chars().next() {
            Some(quote @ ('"' | '\'' | '`')) => {
                let mut inner = rest[1..].to_string();
                // Up to its closing quote, on a later line when this one has none.
                loop {
                    if let Some(end) = closing(&inner, quote) {
                        inner.truncate(end);
                        break;
                    }
                    let Some(next) = lines.next() else { break };
                    inner.push('\n');
                    inner.push_str(next);
                }
                if quote == '"' {
                    inner.replace("\\n", "\n").replace("\\\"", "\"")
                } else {
                    inner
                }
            }
            // A comment after a value has a space before it: `#` alone may be part of a password.
            _ => rest
                .split(" #")
                .next()
                .unwrap_or(rest)
                .trim_end()
                .to_string(),
        };
        found.push(Entry {
            key: key.to_string(),
            value,
        });
    }
    found
}

/// Where a quoted value ends: the first `quote` with no backslash before it.
fn closing(text: &str, quote: char) -> Option<usize> {
    let mut escaped = false;
    for (at, c) in text.char_indices() {
        if escaped {
            escaped = false;
        } else if c == '\\' && quote == '"' {
            escaped = true;
        } else if c == quote {
            return Some(at);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    const ENV: &str = r#"
# Local settings
PORT=3000
NODE_ENV=development
export STRIPE_SECRET_KEY=sk_test_51Hx9QzAcmeExampleKey # from the test account
DATABASE_URL="postgres://acme:pa55wOrdExample@localhost:5432/acme"
SESSION_SECRET='keyboard cat and more'
CACHE_PASSWORD=postgres
NEXT_PUBLIC_URL=https://app.acme.example/some/path
MAP_ID=8f3b2c1d9e7a4f60b5c2
SHORT_TOKEN=abc123
OTHER=${STRIPE_SECRET_KEY}
SIGNING_KEY="-----BEGIN PRIVATE KEY-----
MIIBVgIBADANBgkqhkiG9w0BAQEFAASC
-----END PRIVATE KEY-----"
RELEASED=2026-12-31T10:00:00.000Z
"#;

    fn names(path: &str, text: &str) -> Vec<String> {
        secret_values(path, text)
            .into_iter()
            .map(|(name, _)| name)
            .collect()
    }

    #[test]
    fn an_env_file_gives_its_names_and_only_the_values_worth_hiding() {
        assert_eq!(
            key_names(".env.local", ENV),
            [
                "PORT",
                "NODE_ENV",
                "STRIPE_SECRET_KEY",
                "DATABASE_URL",
                "SESSION_SECRET",
                "CACHE_PASSWORD",
                "NEXT_PUBLIC_URL",
                "MAP_ID",
                "SHORT_TOKEN",
                "OTHER",
                "SIGNING_KEY",
                "RELEASED"
            ]
        );
        let values = secret_values(".env.local", ENV);
        let of = |name: &str| {
            values
                .iter()
                .filter(|(key, _)| key == name)
                .map(|(_, value)| value.as_str())
                .collect::<Vec<_>>()
        };
        assert_eq!(of("STRIPE_SECRET_KEY"), ["sk_test_51Hx9QzAcmeExampleKey"]);
        assert_eq!(
            of("DATABASE_URL"),
            [
                "postgres://acme:pa55wOrdExample@localhost:5432/acme",
                "pa55wOrdExample"
            ]
        );
        assert_eq!(of("SESSION_SECRET"), ["keyboard cat and more"]);
        assert_eq!(of("MAP_ID"), ["8f3b2c1d9e7a4f60b5c2"]);
        assert_eq!(of("SIGNING_KEY").len(), 1, "the whole key under its name");
        assert_eq!(
            of(".env.local"),
            ["MIIBVgIBADANBgkqhkiG9w0BAQEFAASC"],
            "and each of its lines"
        );
        for plain in [
            "PORT",
            "NODE_ENV",
            "CACHE_PASSWORD",
            "NEXT_PUBLIC_URL",
            "SHORT_TOKEN",
            "OTHER",
            "RELEASED",
        ] {
            assert!(of(plain).is_empty(), "{plain}");
        }
    }

    #[test]
    fn a_service_key_a_sign_in_and_a_certificate_give_their_values() {
        let service = r#"{ "type": "service_account", "project_id": "acme-app", "private_key_id": "0a1b2c3d4e5f60718293", "private_key": "-----BEGIN PRIVATE KEY-----\nMIIBVgIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----\n", "client_email": "app@acme.example" }"#;
        let mut keys = key_names("service-account.json", service);
        keys.sort();
        assert_eq!(
            keys,
            [
                "client_email",
                "private_key",
                "private_key_id",
                "project_id",
                "type"
            ]
        );
        let found = names("service-account.json", service);
        assert!(
            found.contains(&"private_key".to_string())
                && found.contains(&"private_key_id".to_string()),
            "{found:?}"
        );
        assert!(
            found.contains(&"service-account.json".to_string()),
            "each line of the key: {found:?}"
        );
        assert!(
            !found.contains(&"client_email".to_string())
                && !found.contains(&"project_id".to_string()),
            "{found:?}"
        );

        let npm = "registry=https://registry.npmjs.org/\n//registry.npmjs.org/:_authToken=npm_acmeExample123\n//npm.acme.example/:_authToken=${NPM_TOKEN}\n";
        assert_eq!(
            secret_values(".npmrc", npm),
            [(".npmrc".to_string(), "npm_acmeExample123".to_string())]
        );
        assert!(key_names(".npmrc", npm).is_empty());
        assert_eq!(
            secret_values(
                ".netrc",
                "machine git.acme.example login sam password pa55wOrdExample"
            ),
            [(".netrc".to_string(), "pa55wOrdExample".to_string())]
        );
        assert_eq!(
            secret_values(
                ".git-credentials",
                "https://sam:ghp_acmeExample1@github.com"
            ),
            [(
                ".git-credentials".to_string(),
                "ghp_acmeExample1".to_string()
            )]
        );

        let pem = "-----BEGIN RSA PRIVATE KEY-----\nMIIBVgIBADANBgkqhkiG9w0BAQEFAASC\nAbCdEfGh12345678\n-----END RSA PRIVATE KEY-----\n-----BEGIN CERTIFICATE-----\nMIIDpublicPublicPublic\n-----END CERTIFICATE-----\n";
        assert_eq!(
            names("certs/dev.pem", pem),
            ["dev.pem", "dev.pem"],
            "the private key's lines, not the public certificate's"
        );
        assert!(key_names("certs/dev.pem", pem).is_empty());
    }

    #[test]
    fn yaml_and_tfvars_read_as_lines() {
        let yaml = "stripe:\n  secret_key: sk_test_51Hx9QzAcmeExampleKey\n  mode: test\n";
        assert_eq!(names("secrets.yml", yaml), ["secret_key"]);
        assert_eq!(
            names(
                "terraform.tfvars",
                "region = \"us-east-1\"\ndb_password = \"pa55wOrdExample\"\n"
            ),
            ["db_password"]
        );
    }

    #[test]
    fn a_broken_file_is_read_as_far_as_it_goes() {
        assert_eq!(key_names(".env", "A=\"never closed\nB=2"), ["A"]);
        assert!(secret_values(".env", "").is_empty());
        assert!(secret_values("service-account.json", "{ not json").is_empty());
    }
}
