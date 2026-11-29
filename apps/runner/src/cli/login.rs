//! `otterflo-runner login`: signs the runner in with a code (contracts/run-locations.md, "Signing
//! the runner in: a code"), the shape of OAuth's device authorization grant (RFC 8628). It never
//! asks for a password, and no token is pasted:
//!
//! 1. `POST /v1/runner/device-codes` with `{ name, os, arch, version }`, no sign-in.
//! 2. It shows the code: "On a computer signed in to Otterflo, open …/runner and enter WDJB-MJHT."
//! 3. It polls `POST /v1/runner/device-codes/token` with `{ deviceCode }` every `interval`
//!    seconds (5 more after each `slow_down`) until the code is approved, denied or expired.
//! 4. The token goes in `<data dir>/token` (`0600`) and what the API said the runner is in
//!    `runner.json`. The token is never printed.
//!
//! `--token-file <file>` takes a token made in Settings › Runners instead, for automation.

use super::layout::{self, IDENTITY_FILE, Identity, Settings, TOKEN_FILE};
use super::{api_error, http_client};
use serde::Deserialize;
use serde_json::{Value, json};
use std::io::Write;
use std::path::PathBuf;
use std::time::Duration;
use tokio::time::Instant;

pub const USAGE: &str = "\
Usage: otterflo-runner login [--api <url>] [--name <name>] [--force]
       otterflo-runner login --token-file <file> [--api <url>] [--force]

Signs this runner in with a code you approve at <Otterflo>/runner, in a browser signed in to
Otterflo. The token is kept in the runner's data folder (RUNNER_DATA_DIR), readable by its user
only, and never printed.

  --api <url>          The Otterflo API's address (default: OTTERFLO_API_URL)
  --name <name>        What Otterflo calls this server (default: its host name)
  --token-file <file>  Use a runner token made in Settings > Runners instead of a code
  --force              Replace a token this runner has already";

#[derive(Clone, Debug)]
pub struct Options {
    pub api: String,
    pub name: String,
    pub data_dir: PathBuf,
    pub token_file: Option<PathBuf>,
    pub force: bool,
    /// One second of the API's `interval` and `expiresIn`. Tests shorten it.
    pub second: Duration,
}

impl Options {
    pub fn parse(args: &[String], settings: &Settings) -> Result<Option<Options>, String> {
        let mut api = settings.get("OTTERFLO_API_URL").map(str::to_string);
        let mut name = None;
        let mut token_file = None;
        let mut force = false;
        let mut rest = args.iter();
        while let Some(arg) = rest.next() {
            let mut value = || {
                rest.next()
                    .cloned()
                    .ok_or_else(|| format!("{arg} needs a value.\n\n{USAGE}"))
            };
            match arg.as_str() {
                "--api" => api = Some(value()?),
                "--name" => name = Some(value()?),
                "--token-file" => token_file = Some(PathBuf::from(value()?)),
                "--force" => force = true,
                "-h" | "--help" => return Ok(None),
                other => return Err(format!("{other} isn't an option of login.\n\n{USAGE}")),
            }
        }
        let api = api
            .map(|url| url.trim().trim_end_matches('/').to_string())
            .filter(|url| url.starts_with("https://") || url.starts_with("http://"))
            .ok_or_else(|| {
                "Name the Otterflo API: --api https://api.otterflo.com, or OTTERFLO_API_URL."
                    .to_string()
            })?;
        let name = name.unwrap_or_else(layout::hostname);
        let name = name.trim().to_string();
        if name.is_empty() || name.chars().count() > 60 {
            return Err("A runner's name is 1 to 60 characters.".into());
        }
        Ok(Some(Options {
            api,
            name,
            data_dir: settings.data_dir(),
            token_file,
            force,
            second: Duration::from_secs(1),
        }))
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeviceCode {
    device_code: String,
    user_code: String,
    verification_uri: String,
    #[serde(default)]
    verification_uri_complete: Option<String>,
    #[serde(default)]
    expires_in: Option<u64>,
    #[serde(default)]
    interval: Option<u64>,
}

/// `WDJB-MJHT`, whether the API sends the dash or not.
pub fn show_code(code: &str) -> String {
    let letters: String = code.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    if letters.len() == 8 {
        format!("{}-{}", &letters[..4], &letters[4..])
    } else {
        code.to_string()
    }
}

/// What the API said the runner is, from the token's answer.
fn identity_of(api: &str, runner: &Value) -> Identity {
    let text = |pointer: &str| {
        runner
            .pointer(pointer)
            .and_then(Value::as_str)
            .map(str::to_string)
    };
    Identity {
        api_url: Some(api.to_string()),
        id: text("/id"),
        name: text("/name"),
        kind: text("/kind"),
        workspace_id: text("/workspaceId").or_else(|| text("/workspace/id")),
        workspace_name: text("/workspace/name").or_else(|| text("/workspaceName")),
    }
}

fn save(options: &Options, token: &str, identity: &Identity) -> Result<(), String> {
    layout::data_folder(&options.data_dir)?;
    let json = serde_json::to_vec_pretty(identity).map_err(|e| e.to_string())?;
    layout::write_private(
        &options.data_dir.join(TOKEN_FILE),
        format!("{token}\n").as_bytes(),
    )?;
    layout::write_private(&options.data_dir.join(IDENTITY_FILE), &json)
}

fn connected(identity: &Identity) -> String {
    let name = identity.name.as_deref().unwrap_or("This server");
    let workspace = identity
        .workspace_name
        .as_deref()
        .unwrap_or("its workspace");
    match identity.kind.as_deref() {
        Some("server") => format!("{name} is connected to {workspace} as your server."),
        Some("workspace") => format!("{name} is connected to {workspace} as a team server."),
        _ => format!("{name} is connected to {workspace}."),
    }
}

/// Signs the runner in. `out` gets what a person reads; the token never goes there.
pub async fn login(options: &Options, out: &mut (dyn Write + Send)) -> Result<Identity, String> {
    let token_path = options.data_dir.join(TOKEN_FILE);
    if !options.force && token_path.exists() {
        return Err(format!(
            "This runner is signed in already ({}). Run `otterflo-runner login --force` to sign it in again.",
            token_path.display()
        ));
    }
    let client = http_client()?;
    if let Some(file) = &options.token_file {
        return from_file(options, file, &client, out).await;
    }
    let started = client
        .post(format!("{}/v1/runner/device-codes", options.api))
        .json(&json!({
            "name": options.name,
            "os": std::env::consts::OS,
            "arch": super::release::this_arch().unwrap_or(std::env::consts::ARCH),
            "version": super::VERSION,
        }))
        .send()
        .await
        .map_err(|error| format!("The API at {} can't be reached ({error}).", options.api))?;
    if !started.status().is_success() {
        let (status, _, message) = api_error(started).await;
        return Err(match status {
            404 => format!("The Otterflo server at {} doesn't sign runners in with a code. Make a token in Settings › Runners, then use `otterflo-runner login --token-file <file>`.", options.api),
            429 => "Too many codes were asked for from this address. Wait a minute and run `otterflo-runner login` again.".into(),
            _ => format!("The API didn't make a code ({status}: {message})."),
        });
    }
    let code: DeviceCode = started
        .json()
        .await
        .map_err(|error| format!("The API's code can't be read ({error})."))?;
    let shown = show_code(&code.user_code);
    let _ = writeln!(
        out,
        "On a computer signed in to Otterflo, open {} and enter {shown}. This server will be called {}.",
        code.verification_uri, options.name
    );
    if let Some(direct) = &code.verification_uri_complete {
        let _ = writeln!(out, "Or open {direct}");
    }
    let _ = writeln!(
        out,
        "Only approve a code shown on a server you set up yourself just now."
    );
    let _ = writeln!(out, "Waiting for the approval…");
    let _ = out.flush();

    let second = options.second;
    let mut interval = second * code.interval.unwrap_or(5).clamp(1, 60) as u32;
    let deadline = Instant::now() + second * code.expires_in.unwrap_or(600).min(3600) as u32;
    loop {
        tokio::time::sleep(interval).await;
        if Instant::now() >= deadline {
            return Err(expired());
        }
        let polled = client
            .post(format!("{}/v1/runner/device-codes/token", options.api))
            .json(&json!({ "deviceCode": code.device_code }))
            .send()
            .await;
        let response = match polled {
            Ok(response) => response,
            // The network or the API is down for a moment: the code still works until it expires.
            Err(_) => continue,
        };
        if response.status().is_success() {
            let body: Value = response
                .json()
                .await
                .map_err(|error| format!("The API's answer can't be read ({error})."))?;
            let token = body
                .get("token")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if !layout::is_runner_token(token) {
                return Err("The API approved the code but sent no runner token.".into());
            }
            let identity = identity_of(&options.api, body.get("runner").unwrap_or(&Value::Null));
            save(options, token, &identity)?;
            let _ = writeln!(out, "{}", connected(&identity));
            return Ok(identity);
        }
        let (status, error_code, message) = api_error(response).await;
        match (status, error_code.as_deref()) {
            (_, Some("authorization_pending")) => {}
            (_, Some("slow_down")) => interval += second * 5,
            (_, Some("expired_token")) => return Err(expired()),
            (_, Some("access_denied")) => {
                return Err("The code was denied, so this server isn't signed in. Run `otterflo-runner login` again for a new code if that was a mistake.".into());
            }
            (429, _) => interval = (interval * 2).min(second * 60),
            (500.., _) => {}
            _ => return Err(format!("The API refused the code ({status}: {message}).")),
        }
    }
}

fn expired() -> String {
    "The code expired before it was approved. Run `otterflo-runner login` again for a new one."
        .into()
}

/// `--token-file`: a token made in Settings › Runners. The API is asked whether it takes it
/// (a work poll that waits for nothing and takes no run) before it is saved.
async fn from_file(
    options: &Options,
    file: &std::path::Path,
    client: &reqwest::Client,
    out: &mut (dyn Write + Send),
) -> Result<Identity, String> {
    let token = std::fs::read_to_string(file)
        .map_err(|error| format!("{} can't be read ({error}).", file.display()))?;
    let token = token.trim();
    if !layout::is_runner_token(token) {
        return Err(format!(
            "{} doesn't hold a runner token (ofrn_ and 43 more characters).",
            file.display()
        ));
    }
    match super::check_token(client, &options.api, token).await {
        Ok(()) => {}
        Err(super::TokenCheck::Refused) => {
            return Err("The API turned this token down: it was revoked, or it belongs to another Otterflo server.".into());
        }
        Err(super::TokenCheck::Unreachable(error)) => return Err(error),
    }
    let identity = Identity {
        api_url: Some(options.api.clone()),
        name: Some(options.name.clone()),
        ..Identity::default()
    };
    save(options, token, &identity)?;
    let _ = writeln!(
        out,
        "Saved the token from {} in {}. The API takes it.",
        file.display(),
        options.data_dir.join(TOKEN_FILE).display()
    );
    Ok(identity)
}

#[cfg(test)]
mod tests {
    use super::super::testing::{FakeApi, Grant};
    use super::*;
    use std::collections::HashMap;

    /// One of the API's seconds, in these tests.
    const SECOND: Duration = Duration::from_millis(20);

    fn options(api: &str, dir: &std::path::Path) -> Options {
        Options {
            api: api.into(),
            name: "alex-server".into(),
            data_dir: dir.to_path_buf(),
            token_file: None,
            force: false,
            second: SECOND,
        }
    }

    fn dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("otterflo-login-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn shows_the_code_with_its_dash() {
        assert_eq!(show_code("WDJBMJHT"), "WDJB-MJHT");
        assert_eq!(show_code("WDJB-MJHT"), "WDJB-MJHT");
        assert_eq!(show_code("ABC"), "ABC");
    }

    #[test]
    fn reads_its_options() {
        let settings = Settings::from_vars(HashMap::from([
            (
                "OTTERFLO_API_URL".into(),
                "https://api.otterflo.example/".into(),
            ),
            ("RUNNER_DATA_DIR".into(), "/srv/runner".into()),
        ]));
        let options = Options::parse(&["--name".into(), "build-box".into()], &settings)
            .unwrap()
            .unwrap();
        assert_eq!(options.api, "https://api.otterflo.example");
        assert_eq!(options.name, "build-box");
        assert_eq!(options.data_dir, PathBuf::from("/srv/runner"));
        assert_eq!(options.second, Duration::from_secs(1));
        assert!(
            Options::parse(&["--help".into()], &settings)
                .unwrap()
                .is_none()
        );
        let none = Settings::from_vars(HashMap::new());
        assert!(
            Options::parse(&[], &none)
                .unwrap_err()
                .contains("Name the Otterflo API")
        );
        assert!(Options::parse(&["--frobnicate".into()], &settings).is_err());
        assert!(Options::parse(&["--name".into(), "x".repeat(61)], &settings).is_err());
    }

    #[tokio::test]
    async fn signs_in_with_a_code_slowing_down_when_asked_and_keeps_the_token_private() {
        let api = FakeApi::start().await;
        api.grant(vec![
            Grant::Pending,
            Grant::SlowDown,
            Grant::Pending,
            Grant::Approved("server"),
        ]);
        let dir = dir("code");
        let mut out = Vec::new();
        let identity = login(&options(&api.url, &dir), &mut out).await.unwrap();
        let out = String::from_utf8(out).unwrap();
        assert!(
            out.contains(&format!(
                "open {}/runner and enter WDJB-MJHT. This server will be called alex-server.",
                api.url
            )),
            "{out}"
        );
        assert!(
            out.contains(&format!("Or open {}/runner?code=WDJB-MJHT", api.url)),
            "{out}"
        );
        assert!(
            out.contains("alex-server is connected to Acme as your server."),
            "{out}"
        );
        assert!(!out.contains(&api.token), "never prints the token");
        assert_eq!(identity.kind.as_deref(), Some("server"));
        assert_eq!(identity.workspace_name.as_deref(), Some("Acme"));
        // What it asked with, and how often it polled: 5 seconds, then 5 more after slow_down.
        let asked = api.asked();
        assert_eq!(asked["name"], "alex-server");
        assert_eq!(asked["os"], std::env::consts::OS);
        assert_eq!(asked["version"], crate::cli::VERSION);
        let gaps = api.poll_gaps();
        assert_eq!(gaps.len(), 4, "{gaps:?}");
        assert!(gaps[0] >= SECOND * 5 && gaps[1] >= SECOND * 5, "{gaps:?}");
        assert!(gaps[2] >= SECOND * 10 && gaps[3] >= SECOND * 10, "{gaps:?}");
        assert_eq!(layout::read_token(&dir), Ok(Some(api.token.clone())));
        let saved = layout::read_identity(&dir).unwrap();
        assert_eq!(saved.api_url.as_deref(), Some(api.url.as_str()));
        assert_eq!(saved.id.as_deref(), Some(super::super::testing::RUNNER_ID));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |name: &str| {
                std::fs::metadata(dir.join(name))
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777
            };
            assert_eq!(mode(TOKEN_FILE), 0o600);
            assert_eq!(mode(IDENTITY_FILE), 0o600);
        }
        // Signed in: another login needs --force.
        let again = login(&options(&api.url, &dir), &mut Vec::new())
            .await
            .unwrap_err();
        assert!(again.contains("signed in already"), "{again}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn says_when_the_code_is_denied_or_expires_and_saves_nothing() {
        let api = FakeApi::start().await;
        let dir = dir("denied");
        api.grant(vec![Grant::Pending, Grant::Denied]);
        let error = login(&options(&api.url, &dir), &mut Vec::new())
            .await
            .unwrap_err();
        assert!(error.contains("The code was denied"), "{error}");
        api.grant(vec![Grant::Expired]);
        let error = login(&options(&api.url, &dir), &mut Vec::new())
            .await
            .unwrap_err();
        assert!(error.contains("The code expired"), "{error}");
        // Pending until its time is over: it gives up then.
        api.grant(vec![]);
        api.expires_in(12);
        let error = login(&options(&api.url, &dir), &mut Vec::new())
            .await
            .unwrap_err();
        assert!(error.contains("The code expired"), "{error}");
        assert_eq!(
            api.poll_gaps().len(),
            2,
            "polled twice in 12 seconds, then stopped"
        );
        assert!(!dir.join(TOKEN_FILE).exists());
    }

    #[tokio::test]
    async fn waits_out_an_api_that_is_down_for_a_moment() {
        let api = FakeApi::start().await;
        api.grant(vec![
            Grant::Failing,
            Grant::RateLimited,
            Grant::Approved("workspace"),
        ]);
        let dir = dir("flaky");
        let mut out = Vec::new();
        login(&options(&api.url, &dir), &mut out).await.unwrap();
        assert!(String::from_utf8(out).unwrap().contains("as a team server"));
        let gaps = api.poll_gaps();
        assert!(gaps[2] >= SECOND * 10, "doubles after a 429: {gaps:?}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn takes_a_token_file_the_api_takes() {
        let api = FakeApi::start().await;
        let dir = dir("file");
        let file = std::env::temp_dir().join(format!("otterflo-token-file-{}", std::process::id()));
        std::fs::write(&file, format!("  {}\n", api.token)).unwrap();
        let mut with_file = options(&api.url, &dir);
        with_file.token_file = Some(file.clone());
        let mut out = Vec::new();
        login(&with_file, &mut out).await.unwrap();
        let out = String::from_utf8(out).unwrap();
        assert!(out.contains("The API takes it."), "{out}");
        assert!(!out.contains(&api.token));
        assert_eq!(layout::read_token(&dir), Ok(Some(api.token.clone())));
        // A token the API doesn't know isn't saved.
        std::fs::write(&file, format!("ofrn_{}", "b".repeat(43))).unwrap();
        with_file.force = true;
        let error = login(&with_file, &mut Vec::new()).await.unwrap_err();
        assert!(error.contains("turned this token down"), "{error}");
        assert_eq!(layout::read_token(&dir), Ok(Some(api.token.clone())));
        std::fs::write(&file, "hunter2").unwrap();
        let error = login(&with_file, &mut Vec::new()).await.unwrap_err();
        assert!(error.contains("doesn't hold a runner token"), "{error}");
        std::fs::remove_dir_all(&dir).unwrap();
        std::fs::remove_file(&file).unwrap();
    }

    #[tokio::test]
    async fn says_when_the_server_has_no_codes() {
        let api = FakeApi::start().await;
        api.no_codes();
        let error = login(&options(&api.url, &dir("none")), &mut Vec::new())
            .await
            .unwrap_err();
        assert!(error.contains("--token-file"), "{error}");
    }
}
