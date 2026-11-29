//! The runner's commands for a server of a person's or a team's own (contracts/run-locations.md,
//! "A personal or team server"): `login`, `logout`, `update`, `doctor` and `version`.
//! `scripts/install-runner.sh` installs the runner with them: the binary, its users and folders,
//! its systemd units, and a sign-in with a code.
//!
//! - [`login`]: signs the runner in with a code a person approves at `/runner`.
//! - [`logout`]: removes the runner from Otterflo (`DELETE /v1/runner/me`), then its token here.
//! - [`update`]: swaps in a newer release once its signature and SHA-256 check out.
//! - [`doctor`]: says, in plain English, what the runner is missing and how to fix it.
//! - [`drain`]: asks a server runner (Otterflo's own) to drain before it is stopped.
//! - [`layout`]: where an installed runner keeps things, and its settings file.
//! - [`release`]: the release the API names, and its checks.
//!
//! None of them sends anything but what it needs: the code, `/v1/runner/me`, the release and its
//! download. No telemetry.

pub mod doctor;
pub mod drain;
pub mod layout;
pub mod login;
pub mod logout;
pub mod release;
pub mod update;

#[cfg(test)]
mod testing;

use serde_json::Value;
use std::collections::HashMap;
use std::time::Duration;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

const USAGE: &str = "\
Usage: otterflo-runner <command>

  remote    Run as a remote runner (contracts/remote-runners.md)
  login     Sign this runner in with a code, or a token file
  logout    Remove this runner from Otterflo, and its token from this machine
  update    Update to the release this runner's Otterflo server names
  doctor    Check what this runner needs, and say how to fix what's missing
  drain     Ask a server runner to drain before it is stopped (REDIS_URL, RUNNER_CONSUMER)
  version   Print the version";

/// The commands' HTTP client: HTTPS (or plain HTTP to a development API), 30 seconds a call.
pub(crate) fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(format!("otterflo-runner/{VERSION}"))
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|error| format!("The runner's HTTP client didn't start ({error})."))
}

/// An error answer's status, `code` and message: `{ "error": { "code", "message" } }` as the
/// API answers, or RFC 8628's `{ "error": "<code>" }`.
pub(crate) async fn api_error(response: reqwest::Response) -> (u16, Option<String>, String) {
    let status = response.status().as_u16();
    let body: Value = response.json().await.unwrap_or(Value::Null);
    let code = body
        .pointer("/error/code")
        .or_else(|| body.get("error").filter(|e| e.is_string()))
        .or_else(|| body.get("code"))
        .and_then(Value::as_str)
        .map(str::to_string);
    let message = body
        .pointer("/error/message")
        .or_else(|| body.get("message"))
        .and_then(Value::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| format!("the API answered {status}"));
    (status, code, message)
}

#[derive(Debug)]
pub(crate) enum TokenCheck {
    /// `401`: revoked, or unknown to this API.
    Refused,
    Unreachable(String),
}

/// Who a runner token is, as `GET /v1/runner/me` says: read only, and it doesn't mark the runner
/// online. `{ runner: { id, name, kind, workspaceId, workspace: { id, name }, person, version } }`.
pub(crate) async fn check_token(
    client: &reqwest::Client,
    api: &str,
    token: &str,
) -> Result<layout::Identity, TokenCheck> {
    let response = client
        .get(format!("{api}/v1/runner/me"))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|error| {
            TokenCheck::Unreachable(format!("the API at {api} can't be reached ({error})."))
        })?;
    match response.status().as_u16() {
        200..=299 => {
            let body: Value = response.json().await.map_err(|error| {
                TokenCheck::Unreachable(format!("the API's answer can't be read ({error})."))
            })?;
            Ok(identity_of(api, body.get("runner").unwrap_or(&Value::Null)))
        }
        401 | 403 => Err(TokenCheck::Refused),
        status => Err(TokenCheck::Unreachable(format!(
            "the API answered {status}."
        ))),
    }
}

/// A runner as the API describes it: the token's answer to `login`, and `/v1/runner/me`.
pub(crate) fn identity_of(api: &str, runner: &Value) -> layout::Identity {
    let text = |pointer: &str| {
        runner
            .pointer(pointer)
            .and_then(Value::as_str)
            .map(str::to_string)
    };
    layout::Identity {
        api_url: Some(api.to_string()),
        id: text("/id"),
        name: text("/name"),
        kind: text("/kind"),
        workspace_id: text("/workspaceId").or_else(|| text("/workspace/id")),
        workspace_name: text("/workspace/name").or_else(|| text("/workspaceName")),
    }
}

/// `otterflo-runner remote`'s settings: the environment, with the runner token from the data
/// folder (`login`'s `token`) and the API's address from `runner.json` when the environment
/// doesn't set them. The data folder is found as `Config` finds it: `RUNNER_DATA_DIR`, else
/// `~/.otterflo-runner`.
pub fn remote_vars(mut vars: HashMap<String, String>) -> anyhow::Result<HashMap<String, String>> {
    let set = |vars: &HashMap<String, String>, name: &str| {
        vars.get(name).is_some_and(|v| !v.trim().is_empty())
    };
    let data_dir = match vars.get("RUNNER_DATA_DIR").filter(|v| !v.trim().is_empty()) {
        Some(dir) => std::path::PathBuf::from(dir.trim()),
        None => match vars.get("HOME").filter(|v| !v.trim().is_empty()) {
            Some(home) => std::path::Path::new(home.trim()).join(".otterflo-runner"),
            None => return Ok(vars),
        },
    };
    if !set(&vars, "OTTERFLO_RUNNER_TOKEN") {
        if let Some(token) = layout::read_token(&data_dir).map_err(anyhow::Error::msg)? {
            vars.insert("OTTERFLO_RUNNER_TOKEN".into(), token);
        }
    }
    if !set(&vars, "OTTERFLO_API_URL") {
        if let Some(api) = layout::read_identity(&data_dir).and_then(|identity| identity.api_url) {
            vars.insert("OTTERFLO_API_URL".into(), api);
        }
    }
    Ok(vars)
}

/// Runs the command `args` names, and returns its exit code; None when `args` names none of
/// these (main goes on to the runner's own modes).
pub fn dispatch(args: &[String], runtime: &tokio::runtime::Runtime) -> Option<i32> {
    let command = args.first().map(String::as_str)?;
    let rest = &args[1..];
    let fail = |message: String| {
        eprintln!("{message}");
        1
    };
    let code = match command {
        "version" | "--version" | "-V" => {
            println!("otterflo-runner {VERSION}");
            0
        }
        "help" | "--help" | "-h" => {
            println!("{USAGE}");
            0
        }
        "drain" => match drain::Options::parse(rest, &|name| std::env::var(name).ok()) {
            Ok(None) => {
                println!("{}", drain::USAGE);
                0
            }
            Ok(Some(options)) => {
                let mut out = std::io::stdout();
                match runtime.block_on(drain::drain(&options, &mut out)) {
                    Ok(code) => code,
                    Err(error) => fail(error),
                }
            }
            Err(error) => fail(error),
        },
        "login" => {
            let settings = layout::Settings::load();
            match login::Options::parse(rest, &settings) {
                Ok(None) => {
                    println!("{}", login::USAGE);
                    0
                }
                Ok(Some(options)) => {
                    let mut out = std::io::stdout();
                    match runtime.block_on(login::login(&options, &mut out)) {
                        Ok(_) => 0,
                        Err(error) => fail(error),
                    }
                }
                Err(error) => fail(error),
            }
        }
        "update" => {
            let settings = layout::Settings::load();
            match update::Options::parse(rest, &settings) {
                Ok(None) => {
                    println!("{}", update::USAGE);
                    0
                }
                Ok(Some(options)) => {
                    let key = match release::built_in_key() {
                        Ok(key) => key,
                        Err(error) => return Some(fail(error)),
                    };
                    let mut out = std::io::stdout();
                    match runtime.block_on(update::update(&options, key.as_deref(), &mut out)) {
                        Ok(_) => 0,
                        Err(error) => fail(error),
                    }
                }
                Err(error) => fail(error),
            }
        }
        "logout" => {
            let settings = layout::Settings::load();
            match logout::Options::parse(rest, &settings) {
                Ok(None) => {
                    println!("{}", logout::USAGE);
                    0
                }
                Ok(Some(options)) => {
                    let mut out = std::io::stdout();
                    match runtime.block_on(logout::logout(&options, &mut out)) {
                        Ok(()) => 0,
                        Err(error) => fail(error),
                    }
                }
                Err(error) => fail(error),
            }
        }
        // The workspace view's root helper on a server (view_helper.rs), run by its own unit.
        #[cfg(unix)]
        "view-helper" => match runtime.block_on(crate::view_helper::main(rest)) {
            Ok(()) => 0,
            Err(error) => fail(format!("The view helper stopped: {error}")),
        },
        "doctor" => {
            if rest.iter().any(|arg| arg == "-h" || arg == "--help") {
                println!("{}", doctor::USAGE);
                return Some(0);
            }
            if let Some(other) = rest.first() {
                return Some(fail(format!(
                    "{other} isn't an option of doctor.\n\n{}",
                    doctor::USAGE
                )));
            }
            match doctor::Doctor::new(layout::Settings::load()) {
                Ok(doctor) => {
                    let (identity, checks) = runtime.block_on(doctor.run());
                    let failed = doctor::print(&identity, &checks, &mut std::io::stdout());
                    i32::from(failed)
                }
                Err(error) => fail(error),
            }
        }
        _ => return None,
    };
    Some(code)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fills_in_the_token_and_the_api_login_saved_for_remote_mode() {
        let dir = std::env::temp_dir().join(format!("otterflo-remote-vars-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        layout::data_folder(&dir).unwrap();
        let vars = HashMap::from([(
            "RUNNER_DATA_DIR".to_string(),
            dir.to_string_lossy().into_owned(),
        )]);
        // Nothing saved: nothing filled in, and Config says what's missing.
        assert_eq!(remote_vars(vars.clone()).unwrap(), vars);
        layout::write_private(
            &dir.join(layout::TOKEN_FILE),
            format!("{}\n", testing::token()).as_bytes(),
        )
        .unwrap();
        let identity = layout::Identity {
            api_url: Some("https://api.otterflo.example".into()),
            ..Default::default()
        };
        layout::write_private(
            &dir.join(layout::IDENTITY_FILE),
            &serde_json::to_vec(&identity).unwrap(),
        )
        .unwrap();
        let filled = remote_vars(vars.clone()).unwrap();
        assert_eq!(filled["OTTERFLO_RUNNER_TOKEN"], testing::token());
        assert_eq!(filled["OTTERFLO_API_URL"], "https://api.otterflo.example");
        let config = crate::config::Config::remote_from_vars(
            &HashMap::from([(
                "MODEL_PROXY_URL".to_string(),
                "http://172.17.0.1:4310".to_string(),
            )])
            .into_iter()
            .chain(filled)
            .collect(),
        );
        assert!(config.is_ok(), "{:?}", config.err());
        // The environment wins.
        let mut mine = vars.clone();
        mine.insert("OTTERFLO_API_URL".into(), "https://other.example".into());
        assert_eq!(
            remote_vars(mine).unwrap()["OTTERFLO_API_URL"],
            "https://other.example"
        );
        // A token file others can read stops it, saying why.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(
                dir.join(layout::TOKEN_FILE),
                std::fs::Permissions::from_mode(0o640),
            )
            .unwrap();
            let error = remote_vars(vars).unwrap_err().to_string();
            assert!(error.contains("can be read by other users"), "{error}");
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn leaves_other_commands_to_main() {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        assert_eq!(dispatch(&["remote".into()], &runtime), None);
        assert_eq!(dispatch(&[], &runtime), None);
        assert_eq!(dispatch(&["version".into()], &runtime), Some(0));
        assert_eq!(
            dispatch(&["doctor".into(), "--now".into()], &runtime),
            Some(1)
        );
    }
}
