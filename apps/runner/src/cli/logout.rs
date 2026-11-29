//! `otterflo-runner logout` (contracts/run-locations.md, "Signing the runner in: a code"): removes
//! this runner from Otterflo with its own token (`DELETE /v1/runner/me`, as removing it in
//! Settings › Runners does), then its token and `runner.json` here, and stops its service.
//!
//! A runner Otterflo has already forgotten (`401`) is signed out here all the same. When the API
//! can't be reached, nothing changes here, so the person can try again; `--local` forgets it on
//! this machine only, for a runner already removed in Settings.

use super::layout::{self, IDENTITY_FILE, Settings, TOKEN_FILE};
use super::{api_error, http_client};
use std::io::Write;
use std::path::PathBuf;

pub const USAGE: &str = "\
Usage: otterflo-runner logout [--local]

Removes this runner from Otterflo, then its token from this machine, and stops its service.

  --local  Only forget it here: for a runner already removed in Settings > Runners";

#[derive(Clone, Debug)]
pub struct Options {
    pub api: Option<String>,
    pub data_dir: PathBuf,
    pub local: bool,
    /// Stop and turn off `otterflo-runner.service` and its update timer when they run.
    pub stop_service: bool,
}

impl Options {
    pub fn parse(args: &[String], settings: &Settings) -> Result<Option<Options>, String> {
        let mut local = false;
        for arg in args {
            match arg.as_str() {
                "--local" => local = true,
                "-h" | "--help" => return Ok(None),
                other => return Err(format!("{other} isn't an option of logout.\n\n{USAGE}")),
            }
        }
        Ok(Some(Options {
            api: settings.api_url(),
            data_dir: settings.data_dir(),
            local,
            stop_service: true,
        }))
    }
}

pub async fn logout(options: &Options, out: &mut (dyn Write + Send)) -> Result<(), String> {
    let token = layout::read_token(&options.data_dir)?;
    let identity = layout::read_identity(&options.data_dir).unwrap_or_default();
    let name = identity
        .name
        .clone()
        .unwrap_or_else(|| "This runner".into());
    let Some(token) = token else {
        forget(options)?;
        let _ = writeln!(
            out,
            "This runner isn't signed in: there is no token in {}.",
            options.data_dir.display()
        );
        return Ok(());
    };
    if !options.local {
        let api = options.api.as_deref().ok_or_else(|| {
            "This runner doesn't know its Otterflo API: set OTTERFLO_API_URL, or use `otterflo-runner logout --local` to forget it here only.".to_string()
        })?;
        let removed = http_client()?
            .delete(format!("{api}/v1/runner/me"))
            .bearer_auth(&token)
            .send()
            .await
            .map_err(|error| {
                format!("The API at {api} can't be reached ({error}), so {name} is still signed in. Try again, or remove it in Settings › Runners and run `otterflo-runner logout --local`.")
            })?;
        match removed.status().as_u16() {
            200..=299 => {
                let _ = writeln!(out, "Removed {} from Otterflo.", identity.describe());
            }
            // Removed already, in Settings or by another logout.
            401 => {
                let _ = writeln!(out, "Otterflo had already removed {name}.");
            }
            _ => {
                let (status, _, message) = api_error(removed).await;
                return Err(format!(
                    "The API didn't remove {name} ({status}: {message}), so it is still signed in here."
                ));
            }
        }
    }
    if options.stop_service {
        stop_service(out);
    }
    forget(options)?;
    let _ = writeln!(
        out,
        "Removed its token and runner.json from {}.",
        options.data_dir.display()
    );
    Ok(())
}

/// The token and `runner.json` go; the rest of the data folder (its records) stays.
fn forget(options: &Options) -> Result<(), String> {
    for name in [TOKEN_FILE, IDENTITY_FILE] {
        let path = options.data_dir.join(name);
        match std::fs::remove_file(&path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => {
                return Err(format!(
                    "{} couldn't be removed ({error}). Run it with sudo.",
                    path.display()
                ));
            }
        }
    }
    Ok(())
}

/// Without its token the service would only start again and stop: it is turned off instead.
fn stop_service(out: &mut (dyn Write + Send)) {
    let active = |unit: &str| {
        std::process::Command::new("systemctl")
            .args(["is-active", "--quiet", unit])
            .status()
            .is_ok_and(|status| status.success())
    };
    let units: Vec<&str> = [layout::SERVICE, layout::UPDATE_TIMER, layout::VIEW_HELPER]
        .into_iter()
        .filter(|unit| active(unit))
        .collect();
    if units.is_empty() {
        return;
    }
    let stopped = std::process::Command::new("systemctl")
        .args(["disable", "--now", "--quiet"])
        .args(&units)
        .status()
        .is_ok_and(|status| status.success());
    let named = match units.split_last() {
        Some((last, [])) => last.to_string(),
        Some((last, rest)) => format!("{} and {last}", rest.join(", ")),
        None => String::new(),
    };
    let _ = if stopped {
        writeln!(out, "Stopped and turned off {named}.")
    } else {
        writeln!(
            out,
            "Stop it with `sudo systemctl disable --now {}`.",
            units.join(" ")
        )
    };
}

#[cfg(test)]
mod tests {
    use super::super::testing::{FakeApi, token};
    use super::*;

    fn signed_in(name: &str, api: &str) -> (PathBuf, Options) {
        let dir =
            std::env::temp_dir().join(format!("otterflo-logout-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        layout::data_folder(&dir).unwrap();
        layout::write_private(&dir.join(TOKEN_FILE), format!("{}\n", token()).as_bytes()).unwrap();
        let identity = layout::Identity {
            api_url: Some(api.into()),
            name: Some("acme-build".into()),
            kind: Some("workspace".into()),
            workspace_name: Some("Acme".into()),
            ..Default::default()
        };
        layout::write_private(
            &dir.join(IDENTITY_FILE),
            &serde_json::to_vec(&identity).unwrap(),
        )
        .unwrap();
        std::fs::write(dir.join("runs.json"), br#"{"runs":[]}"#).unwrap();
        let options = Options {
            api: Some(api.into()),
            data_dir: dir.clone(),
            local: false,
            stop_service: false,
        };
        (dir, options)
    }

    #[tokio::test]
    async fn removes_the_runner_from_otterflo_then_its_token_here() {
        let api = FakeApi::start().await;
        let (dir, options) = signed_in("removes", &api.url);
        let mut out = Vec::new();
        logout(&options, &mut out).await.unwrap();
        let out = String::from_utf8(out).unwrap();
        assert!(
            out.contains("Removed acme-build, a team server in Acme from Otterflo."),
            "{out}"
        );
        assert_eq!(api.removed(), 1, "DELETE /v1/runner/me with its token");
        assert!(!dir.join(TOKEN_FILE).exists() && !dir.join(IDENTITY_FILE).exists());
        assert!(dir.join("runs.json").exists(), "its records stay");
        assert!(!out.contains(&token()));
        // Again: not signed in, nothing to call.
        let mut out = Vec::new();
        logout(&options, &mut out).await.unwrap();
        assert!(String::from_utf8(out).unwrap().contains("isn't signed in"));
        assert_eq!(api.removed(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn a_runner_otterflo_already_removed_is_signed_out_here_too() {
        let api = FakeApi::start().await;
        api.revoke();
        let (dir, options) = signed_in("revoked", &api.url);
        let mut out = Vec::new();
        logout(&options, &mut out).await.unwrap();
        assert!(
            String::from_utf8(out)
                .unwrap()
                .contains("Otterflo had already removed acme-build.")
        );
        assert!(!dir.join(TOKEN_FILE).exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn keeps_the_token_when_the_api_is_out_of_reach_unless_told_local() {
        let (dir, mut options) = signed_in("offline", "http://127.0.0.1:9");
        let error = logout(&options, &mut Vec::new()).await.unwrap_err();
        assert!(
            error.contains("still signed in") && error.contains("logout --local"),
            "{error}"
        );
        assert!(dir.join(TOKEN_FILE).exists() && dir.join(IDENTITY_FILE).exists());
        options.local = true;
        logout(&options, &mut Vec::new()).await.unwrap();
        assert!(!dir.join(TOKEN_FILE).exists() && !dir.join(IDENTITY_FILE).exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn reads_its_options() {
        let settings = Settings::from_vars(std::collections::HashMap::from([
            (
                "OTTERFLO_API_URL".into(),
                "https://api.otterflo.example".into(),
            ),
            ("RUNNER_DATA_DIR".into(), "/srv/runner".into()),
        ]));
        let options = Options::parse(&["--local".into()], &settings)
            .unwrap()
            .unwrap();
        assert!(options.local && options.stop_service);
        assert_eq!(options.api.as_deref(), Some("https://api.otterflo.example"));
        assert!(Options::parse(&["--everywhere".into()], &settings).is_err());
        assert!(Options::parse(&["-h".into()], &settings).unwrap().is_none());
    }
}
