//! A remote runner's data sources (contracts/remote-runners.md, "Sources on a runner"). The API
//! keeps no connection for a source a runner serves: the runner's sources file holds it, by
//! source id, and fills it into each request the API sends. The file is read for every request,
//! so edits apply at once. Its passwords never leave this machine, and are never logged.
//!
//! ```json
//! { "sources": { "<source id>": { "host": "db.internal", "port": 5432, "database": "app",
//!   "user": "otterflo_reader", "passwordEnv": "APP_DB_PASSWORD", "sslMode": "require" } } }
//! ```

use crate::sources::protocol::{ErrorCode, ReplyError, Request};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::path::Path;

/// One source's settings. No Debug: it can hold the password.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LocalSource {
    host: String,
    #[serde(default)]
    port: Option<u16>,
    database: String,
    user: String,
    #[serde(default)]
    password: Option<String>,
    /// An environment variable that holds the password, so the file need not.
    #[serde(default)]
    password_env: Option<String>,
    #[serde(default)]
    ssl_mode: Option<String>,
}

#[derive(Deserialize)]
struct SourcesFile {
    #[serde(default)]
    sources: BTreeMap<String, LocalSource>,
}

fn unreachable(message: impl Into<String>) -> ReplyError {
    ReplyError::new(ErrorCode::Unreachable, message)
}

/// The sources file, or why it can't be read. A missing file is an empty one. Its errors say
/// where, never what: a value in it could be a password.
fn read(path: &Path) -> Result<SourcesFile, ReplyError> {
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|error| {
            unreachable(format!(
                "This runner's sources file ({}) can't be read: line {}, column {}.",
                path.display(),
                error.line(),
                error.column()
            ))
        }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(SourcesFile {
            sources: BTreeMap::new(),
        }),
        Err(_) => Err(unreachable(format!(
            "This runner's sources file ({}) can't be read.",
            path.display()
        ))),
    }
}

/// The source ids this runner has settings for, for its heartbeat.
pub fn source_ids(path: &Path) -> Vec<String> {
    read(path)
        .map(|file| file.sources.into_keys().collect())
        .unwrap_or_default()
}

/// A request from the API with the source's connection filled in from the sources file. The
/// file always wins: whatever connection the request may carry is replaced.
pub fn fill(mut request: Value, path: &Path) -> Result<Request, ReplyError> {
    let source_id = request
        .pointer("/source/id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let mut file = read(path)?;
    let Some(local) = file.sources.remove(&source_id) else {
        return Err(unreachable(format!(
            "This runner has no settings for the source {source_id}. Add it to its sources file."
        )));
    };
    let password = match (&local.password, &local.password_env) {
        (_, Some(name)) => match std::env::var(name) {
            Ok(value) if !value.is_empty() => Some(value),
            _ => {
                return Err(unreachable(format!(
                    "The password for the source {source_id} is to come from {name}, which is not set on this runner."
                )));
            }
        },
        (Some(password), None) => Some(password.clone()),
        (None, None) => None,
    };
    let connection = json!({
        "host": local.host,
        "port": local.port.unwrap_or(5432),
        "database": local.database,
        "user": local.user,
        "password": password,
        "sslMode": local.ssl_mode.unwrap_or_else(|| "prefer".into()),
    });
    match request.get_mut("source").and_then(Value::as_object_mut) {
        Some(source) => {
            source.insert("connection".into(), connection);
        }
        None => {
            return Err(ReplyError::new(
                ErrorCode::Internal,
                "The request names no source.",
            ));
        }
    }
    serde_json::from_value(request).map_err(|_| {
        ReplyError::new(
            ErrorCode::Internal,
            format!("The request for the source {source_id} can't be read, or its settings on this runner aren't valid."),
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sources::protocol::{Enforcement, Op, SslMode};

    fn request() -> Value {
        json!({
            "id": "7a1d0c2e-0000-4000-8000-000000000001",
            "op": "query",
            "expiresAt": "2026-11-24T10:00:00Z",
            "source": { "id": "s-larkspur", "workspaceId": "w", "kind": "postgres", "schemas": ["otterflo_support"], "enforcement": "database",
                        // A connection the request carries is never used: the file wins.
                        "connection": { "host": "evil.example", "database": "x", "user": "y", "password": "z" } },
            "query": { "sql": "SELECT id FROM accounts", "maxRows": 10, "audience": { "id": "a1", "name": "Support", "dbRole": "otterflo_support" },
                       "tables": [{ "schema": "otterflo_support", "table": "contacts", "columns": { "email": { "access": "masked", "mask": "email" } } }] }
        })
    }

    #[test]
    fn fills_the_connection_from_the_sources_file() {
        let dir = super::super::store::tests::temp_dir("sources");
        let path = dir.join("sources.json");
        std::fs::write(
            &path,
            serde_json::to_vec(&json!({ "sources": {
                "s-larkspur": { "host": "demo-db", "database": "larkspur", "user": "otterflo_reader", "passwordEnv": "OTTERFLO_TEST_LARKSPUR_PASSWORD", "sslMode": "disable" },
                "s-other": { "host": "other", "port": 6543, "database": "d", "user": "u", "password": "local-only" }
            }}))
            .unwrap(),
        )
        .unwrap();
        // SAFETY: tests in this module are the only ones that read this variable.
        unsafe { std::env::set_var("OTTERFLO_TEST_LARKSPUR_PASSWORD", "local-only-demo-reader") };
        let filled = fill(request(), &path).unwrap();
        assert_eq!(filled.op, Op::Query);
        assert_eq!(filled.source.connection.host, "demo-db");
        assert_eq!(filled.source.connection.port, 5432);
        assert_eq!(filled.source.connection.ssl_mode, SslMode::Disable);
        assert_eq!(
            filled.source.connection.password.as_deref(),
            Some("local-only-demo-reader")
        );
        assert_eq!(filled.source.enforcement, Enforcement::Database);
        // The asker's levels come from the API, as they are.
        let query = filled.query.unwrap();
        assert_eq!(query.tables[0].columns.len(), 1);
        assert_eq!(source_ids(&path), vec!["s-larkspur", "s-other"]);

        // A source it has no settings for is refused, plainly.
        let mut unknown = request();
        unknown["source"]["id"] = json!("s-missing");
        let error = fill(unknown, &path).err().unwrap();
        assert_eq!(error.code, ErrorCode::Unreachable);
        assert_eq!(
            error.message,
            "This runner has no settings for the source s-missing. Add it to its sources file."
        );
        // A broken file says where, never what.
        std::fs::write(
            &path,
            b"{ \"sources\": { \"s\": { \"password\": \"hunter2\" ",
        )
        .unwrap();
        let broken = fill(request(), &path).err().unwrap();
        assert!(broken.message.contains("line 1"), "{}", broken.message);
        assert!(!broken.message.contains("hunter2"));
        // No file: no sources.
        std::fs::remove_file(&path).unwrap();
        assert!(source_ids(&path).is_empty());
        assert_eq!(
            fill(request(), &path).err().unwrap().code,
            ErrorCode::Unreachable
        );
        std::fs::remove_dir_all(dir).unwrap();
    }
}
