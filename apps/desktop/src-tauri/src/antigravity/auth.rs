//! Signing in to Antigravity, in the profile of the Otterflo account (contracts/desktop.md,
//! "Antigravity", Signing in), as T3 Code does it, and only when the person clicks:
//!
//! 1. **Sign in with Google** starts `agy acp --gemini-dir <profile> --app-data-dir
//!    antigravity-acp --login` (Google's "sign in by pasting a code, then exit"), with the clean
//!    environment of [`super::environment`]. `agy` prints Google's sign-in link; the app opens it
//!    in the person's browser.
//! 2. Google's page shows a code. The person pastes it in the card; the app writes it, one line,
//!    to `agy`'s standard input. `agy` exits 0 once it has signed in.
//! 3. The app checks it with a fresh `agy acp`: `initialize`, `authenticate` (`oauth-personal`)
//!    and `session/new` in an empty folder, then ends it.
//!
//! `agy` keeps the Google tokens in the profile. Otterflo never opens, reads, copies, logs or
//! forwards them: this code only starts `agy`, reads its link, and writes the code the person
//! typed. Sign-out is ACP `logout`, which `agy` carries out itself.

use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

use super::{Profile, browser};
use crate::mac_runs::acp::{AcpError, Connection, Handler, METHOD_NOT_FOUND};
use crate::mac_runs::run::{AgentCommand, adapter_command, end_process};

/// How long `agy` may take to show Google's link (it unpacks itself on every start).
const LINK_WAIT: Duration = Duration::from_secs(90);
/// How long `agy` may take to finish signing in once it has the code.
const CODE_WAIT: Duration = Duration::from_secs(120);
/// How long a check (`initialize`, `authenticate`, `session/new`) may take.
const CHECK_WAIT: Duration = Duration::from_secs(120);

/// Why signing in, checking or signing out didn't work.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuthError {
    /// `sign_in_failed`, `signed_out` (the check found no sign-in) or `invalid` (not a code).
    pub code: &'static str,
    pub message: String,
}

impl AuthError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into() }
    }
}

/// What the app needs to start `agy`: the program, the profile, the app's temporary folder for it
/// (the `BROWSER` helper's and each process's own), and the login shell's `PATH`.
#[derive(Debug, Clone)]
pub struct Launch {
    pub agy: PathBuf,
    pub profile: Profile,
    pub base: PathBuf,
    pub path_var: Option<String>,
}

impl Launch {
    /// `agy acp …` with `extra`, its environment, and its own temporary folder (removed by the caller).
    pub fn command(&self, extra: &[&str]) -> std::io::Result<(AgentCommand, PathBuf)> {
        self.profile.prepare()?;
        let helper = browser::helper(&self.base)?;
        let tmp = browser::run_dir(&self.base)?;
        let mut command = super::run_command(&self.agy, &self.profile, &helper, &tmp, self.path_var.as_deref());
        command.args = super::args(&self.profile, extra);
        command.temp = Some(tmp.clone());
        Ok((command, tmp))
    }
}

/// Lines `agy` writes besides ACP, watched for a sign-in link.
#[derive(Default)]
struct Watch {
    link: Mutex<Option<String>>,
    connection: std::sync::OnceLock<Arc<Connection>>,
}

impl Watch {
    fn saw(&self, line: &str) {
        if let Some(url) = browser::sign_in_url(line) {
            *self.link.lock().unwrap() = Some(url);
            // A check never signs in: it ends at the first sign-in link.
            if let Some(connection) = self.connection.get() {
                connection.close("Antigravity asked to sign in.");
            }
        }
    }
}

#[async_trait]
impl Handler for Watch {
    async fn request(&self, method: &str, _params: Value) -> Result<Value, AcpError> {
        Err(AcpError::new(METHOD_NOT_FOUND, format!("Otterflo does not offer {method}.")))
    }
    fn notification(&self, _method: &str, _params: Value) {}
    fn text_line(&self, line: &str) {
        self.saw(line);
    }
}

/// A short-lived `agy acp`, spoken to over ACP: Install's check, the sign-in check, sign-out.
pub struct Agy {
    child: tokio::process::Child,
    connection: Arc<Connection>,
    watch: Arc<Watch>,
    tmp: PathBuf,
}

impl Agy {
    pub fn start(launch: &Launch) -> Result<Self, AuthError> {
        let failed = |error: std::io::Error| AuthError::new("sign_in_failed", format!("agy didn't start ({error})."));
        let (agent, tmp) = launch.command(&[]).map_err(failed)?;
        let mut command = adapter_command(&agent, &tmp);
        let mut child = command.spawn().map_err(failed)?;
        let (Some(stdin), Some(stdout), Some(stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
            return Err(AuthError::new("sign_in_failed", "agy didn't start."));
        };
        let watch = Arc::new(Watch::default());
        let connection = Connection::start(stdout, stdin, watch.clone());
        let _ = watch.connection.set(connection.clone());
        let watching = watch.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                watching.saw(&line);
            }
        });
        Ok(Self { child, connection, watch, tmp })
    }

    pub async fn request(&self, method: &str, params: Value) -> Result<Value, AcpError> {
        match tokio::time::timeout(CHECK_WAIT, self.connection.request(method, params)).await {
            Ok(answer) => answer,
            Err(_) => Err(AcpError::internal(format!("agy didn't answer {method} in time."))),
        }
    }

    /// `initialize`, as a run sends it.
    pub async fn initialize(&self) -> Result<Value, AcpError> {
        self.request("initialize", initialize_params()).await
    }

    /// Whether `agy` asked to sign in (its link came instead of an answer).
    pub fn asked_to_sign_in(&self) -> bool {
        self.watch.link.lock().unwrap().is_some()
    }

    pub async fn end(mut self) {
        self.connection.close("Done.");
        end_process(&mut self.child).await;
        let _ = std::fs::remove_dir_all(&self.tmp);
    }
}

/// `initialize`'s params: protocol 1, no file system or terminal of the client's (`agy` edits
/// with diffs, on the real files), and Otterflo's name, said honestly.
pub fn initialize_params() -> Value {
    json!({
        "protocolVersion": crate::mac_runs::acp::PROTOCOL_VERSION,
        "clientCapabilities": { "fs": { "readTextFile": false, "writeTextFile": false }, "terminal": false },
        "clientInfo": client_info(),
    })
}

/// Who is asking: `{ name: "otterflo", title: "Otterflo", version }`.
pub fn client_info() -> Value {
    json!({ "name": "otterflo", "title": "Otterflo", "version": env!("CARGO_PKG_VERSION") })
}

/// `agy`'s version, as `initialize` says it (`agentInfo.version`).
pub fn version_of(init: &Value) -> Option<String> {
    init.pointer("/agentInfo/version").and_then(Value::as_str).map(|v| v.trim_start_matches("agy_acp_server_").to_string())
}

/// The code the person pasted: Google's code (letters, digits, `/ . _ ~ -`), or the whole
/// address of Google's callback page with it. Anything else is refused before `agy` sees it.
pub fn valid_code(text: &str) -> Option<String> {
    let text = text.trim();
    let code_like = |code: &str| !code.is_empty() && code.len() <= 2048 && code.chars().all(|c| c.is_ascii_alphanumeric() || "/._~-".contains(c));
    if code_like(text) {
        return Some(text.to_string());
    }
    let url = url::Url::parse(text).ok()?;
    let codes: Vec<String> = url.query_pairs().filter(|(key, _)| key == "code").map(|(_, value)| value.into_owned()).collect();
    (url.scheme() == "https" && url.host_str() == Some("antigravity.google") && url.path() == "/oauth-callback" && codes.len() == 1 && code_like(&codes[0]))
        .then(|| text.to_string())
}

/// A sign-in waiting for the person's code: `agy acp --login`, its link shown.
pub struct Login {
    child: tokio::process::Child,
    stdin: tokio::process::ChildStdin,
    tmp: PathBuf,
    pub url: String,
    said: Arc<Mutex<String>>,
}

/// Starts `agy acp --login` and waits for Google's link.
pub async fn start_login(launch: &Launch) -> Result<Login, AuthError> {
    let failed = |error: std::io::Error| AuthError::new("sign_in_failed", format!("agy didn't start ({error})."));
    let (agent, tmp) = launch.command(&["--login"]).map_err(failed)?;
    let mut command = adapter_command(&agent, &tmp);
    command.stdin(Stdio::piped());
    let mut child = command.spawn().map_err(failed)?;
    let (Some(stdin), Some(stdout), Some(stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
        return Err(AuthError::new("sign_in_failed", "agy didn't start."));
    };
    let (found, mut link) = tokio::sync::mpsc::unbounded_channel::<String>();
    let said = Arc::new(Mutex::new(String::new()));
    for (stream, keep) in [(Box::new(stdout) as Box<dyn tokio::io::AsyncRead + Unpin + Send>, false), (Box::new(stderr), true)] {
        let (found, said) = (found.clone(), said.clone());
        tokio::spawn(async move {
            let mut lines = BufReader::new(stream).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                match browser::sign_in_url(&line) {
                    Some(url) => {
                        let _ = found.send(url);
                    }
                    None if keep && !line.trim().is_empty() => *said.lock().unwrap() = crate::mac_runs::rules::clip(&line, 300),
                    None => {}
                }
            }
        });
    }
    drop(found);
    let url = tokio::time::timeout(LINK_WAIT, link.recv()).await.ok().flatten();
    match url {
        Some(url) => Ok(Login { child, stdin, tmp, url, said }),
        None => {
            let said = said.lock().unwrap().clone();
            end_process(&mut child).await;
            let _ = std::fs::remove_dir_all(&tmp);
            let why = if said.is_empty() { String::new() } else { format!(" It said: {said}") };
            Err(AuthError::new("sign_in_failed", format!("agy didn't show Google's sign-in link.{why}")))
        }
    }
}

impl Login {
    /// Writes the person's code to `agy` and waits for it to finish signing in.
    pub async fn finish(mut self, code: &str) -> Result<(), AuthError> {
        let Some(code) = valid_code(code) else {
            self.cancel().await;
            return Err(AuthError::new("invalid", "That isn't the code Google showed. Start sign-in again, and paste the code from Google's page."));
        };
        let wrote = async {
            self.stdin.write_all(format!("{code}\n").as_bytes()).await?;
            self.stdin.flush().await
        };
        if wrote.await.is_err() {
            self.cancel().await;
            return Err(AuthError::new("sign_in_failed", "agy stopped before it got the code. Start sign-in again."));
        }
        let status = tokio::time::timeout(CODE_WAIT, self.child.wait()).await;
        let said = self.said.lock().unwrap().clone();
        let ok = matches!(status, Ok(Ok(status)) if status.success());
        self.cancel().await;
        if ok {
            return Ok(());
        }
        let why = if said.is_empty() { String::new() } else { format!(" It said: {said}") };
        Err(AuthError::new("sign_in_failed", format!("Google didn't finish signing in to Antigravity. Start sign-in again.{why}")))
    }

    /// Ends the sign-in: `agy` is ended, with its process group.
    pub async fn cancel(mut self) {
        end_process(&mut self.child).await;
        let _ = std::fs::remove_dir_all(&self.tmp);
    }
}

/// Checks the profile is signed in: `initialize`, `authenticate` (`oauth-personal`, the profile's
/// own stored sign-in) and `session/new` in an empty folder. Returns `agy`'s version. A sign-in
/// link instead of an answer, or "Authentication required", is `signed_out`.
pub async fn check(launch: &Launch) -> Result<Option<String>, AuthError> {
    let agy = Agy::start(launch)?;
    let result = async {
        let init = agy.initialize().await?;
        agy.request("authenticate", json!({ "methodId": super::SIGN_IN_METHOD })).await?;
        let cwd = agy.tmp.clone();
        agy.request("session/new", json!({ "cwd": cwd, "mcpServers": [] })).await?;
        Ok::<_, AcpError>(version_of(&init))
    }
    .await;
    let asked = agy.asked_to_sign_in();
    agy.end().await;
    match result {
        Ok(version) if !asked => Ok(version),
        Ok(_) => Err(AuthError::new("signed_out", "Antigravity isn't signed in on this Mac.")),
        Err(error) if asked || signed_out_error(&error) => Err(AuthError::new("signed_out", "Antigravity isn't signed in on this Mac.")),
        Err(error) => Err(AuthError::new("sign_in_failed", format!("Antigravity didn't start a session: {}", crate::mac_runs::rules::clip(&error.message, 300)))),
    }
}

/// Whether `agy` said nobody is signed in: "Authentication required" (`-32000`), or that it has no
/// browser to sign in with.
pub fn signed_out_error(error: &AcpError) -> bool {
    error.code == crate::mac_runs::acp::AUTH_REQUIRED || error.message.starts_with("No browser is available here") || error.message.contains("Authentication required")
}

/// Signs the profile out: ACP `logout`, which `agy` carries out itself.
pub async fn sign_out(launch: &Launch) -> Result<(), AuthError> {
    let agy = Agy::start(launch)?;
    let result = async {
        agy.initialize().await?;
        agy.request("logout", json!({})).await
    }
    .await;
    agy.end().await;
    result.map(|_| ()).map_err(|error| AuthError::new("sign_in_failed", format!("Antigravity didn't sign out: {}", crate::mac_runs::rules::clip(&error.message, 300))))
}

#[cfg(test)]
pub mod tests {
    use std::os::unix::fs::PermissionsExt;
    use std::path::Path;

    use super::*;

    /// A stand-in `agy` (a shell script): `acp --login` prints a sign-in link and takes the code
    /// `4/0Ab-good`; `acp` answers `initialize` (as `version`), `authenticate`, `session/new` (with
    /// agy 1.5's modes) and `logout`, unless the profile has no `signed-in` mark, when
    /// `authenticate` prints a link and `session/new` says "Authentication required". It notes its
    /// arguments and environment.
    pub fn fake_agy(dir: &Path, version: &str) -> PathBuf {
        let path = dir.join("agy");
        let script = r#"#!/bin/sh
gemini=""
prev=""
for arg in "$@"; do
  [ "$prev" = "--gemini-dir" ] && gemini="$arg"
  prev="$arg"
done
echo "$@" > "$gemini/args.txt"
env > "$gemini/env.txt"
case " $* " in
  *" --login "*)
    echo "Opening sign-in..."
    echo "https://accounts.google.com/o/oauth2/auth?redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&response_type=code&state=s1"
    IFS= read -r code
    if [ "$code" = "4/0Ab-good" ]; then touch "$gemini/signed-in"; exit 0; fi
    echo "invalid_grant" >&2
    exit 3;;
esac
while IFS= read -r line; do
  id=$(printf '%s' "$line" | sed -n 's/^{"jsonrpc":"2.0","id":\([0-9][0-9]*\).*/\1/p')
  case "$line" in
    *'"method":"initialize"'*) printf '{"jsonrpc":"2.0","id":%s,"result":{"protocolVersion":2,"agentCapabilities":{"loadSession":true,"mcpCapabilities":{"http":true,"sse":true},"auth":{"logout":{}}},"authMethods":[{"id":"oauth-personal","name":"Log in with Google"}],"agentInfo":{"name":"Antigravity ACP Server","title":"Google Antigravity","version":"VERSION"}}}\n' "$id";;
    *'"method":"authenticate"'*)
      if [ -f "$gemini/signed-in" ]; then printf '{"jsonrpc":"2.0","id":%s,"result":{}}\n' "$id";
      else "$BROWSER" "https://accounts.google.com/o/oauth2/v2/auth?state=s2&response_type=code&redirect_uri=http://127.0.0.1:4567/"; fi;;
    *'"method":"session/new"'*)
      if [ -f "$gemini/signed-in" ]; then printf '{"jsonrpc":"2.0","id":%s,"result":{"sessionId":"s-1","configOptions":[{"id":"mode","category":"mode","type":"select","currentValue":"auto_edit","options":[{"value":"default"},{"value":"auto_edit"},{"value":"yolo"}]}]}}\n' "$id";
      else printf '{"jsonrpc":"2.0","id":%s,"error":{"code":-32000,"message":"Authentication required"}}\n' "$id"; fi;;
    *'"method":"logout"'*) rm -f "$gemini/signed-in"; printf '{"jsonrpc":"2.0","id":%s,"result":{}}\n' "$id";;
    *'"method":"session/set_mode"'*|*'"method":"session/set_config_option"'*) printf '{"jsonrpc":"2.0","id":%s,"result":{}}\n' "$id";;
    *'"method":"session/prompt"'*)
      printf '%s\n' "$line" > "$gemini/prompt.json"
      printf '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s-1","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"Done here."}}}}\n'
      printf '{"jsonrpc":"2.0","id":%s,"result":{"stopReason":"end_turn","usage":{"inputTokens":40,"outputTokens":3,"totalTokens":54,"cachedReadTokens":11}}}\n' "$id";;
  esac
done
"#
        .replace("VERSION", version);
        std::fs::write(&path, script).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    pub fn launch(dir: &Path, agy: PathBuf) -> Launch {
        Launch { agy, profile: Profile::of(&dir.join("data"), "user-alex"), base: dir.join("tmp/otterflo-agy"), path_var: Some("/usr/bin:/bin".into()) }
    }

    #[test]
    fn takes_only_googles_code_or_its_callback_page() {
        assert_eq!(valid_code(" 4/0Ab-code_1.x~ ").as_deref(), Some("4/0Ab-code_1.x~"));
        let page = "https://antigravity.google/oauth-callback?state=s1&code=4/0Ab-code";
        assert_eq!(valid_code(page).as_deref(), Some(page));
        assert_eq!(valid_code("https://evil.example/oauth-callback?code=4/0Ab"), None);
        assert_eq!(valid_code("4/0Ab; rm -rf ~"), None);
        assert_eq!(valid_code(""), None);
    }

    #[tokio::test]
    async fn signs_in_with_the_pasted_code_then_checks_and_signs_out() {
        let dir = tempfile::tempdir().unwrap();
        let launch = launch(dir.path(), fake_agy(dir.path(), "1.5.14"));
        // Not signed in yet: the check ends at the sign-in link agy asked the helper to open.
        assert_eq!(check(&launch).await.unwrap_err().code, "signed_out");
        let login = start_login(&launch).await.unwrap();
        assert!(login.url.starts_with("https://accounts.google.com/o/oauth2/auth?"));
        login.finish("4/0Ab-good").await.unwrap();
        assert_eq!(check(&launch).await.unwrap().as_deref(), Some("1.5.14"));
        let args = std::fs::read_to_string(launch.profile.dir.join("args.txt")).unwrap();
        assert_eq!(args.trim(), format!("acp --gemini-dir {} --app-data-dir antigravity-acp", launch.profile.dir.display()));
        let env = std::fs::read_to_string(launch.profile.dir.join("env.txt")).unwrap();
        assert!(env.contains("AGY_ACP_FORCE_FILE_STORAGE=1") && env.contains("SSH_CONNECTION=127.0.0.1 0 127.0.0.1 0"));
        assert!(env.contains(&format!("GEMINI_HOME={}", launch.profile.dir.display())));
        sign_out(&launch).await.unwrap();
        assert_eq!(check(&launch).await.unwrap_err().code, "signed_out");
        // Each process's own temporary folder is gone.
        let left: Vec<_> = std::fs::read_dir(&launch.base).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with("run-")).collect();
        assert!(left.is_empty());
    }

    #[tokio::test]
    async fn says_so_when_google_turns_the_code_down() {
        let dir = tempfile::tempdir().unwrap();
        let launch = launch(dir.path(), fake_agy(dir.path(), "1.5.14"));
        let refused = start_login(&launch).await.unwrap().finish("4/0Ab-wrong").await.unwrap_err();
        assert_eq!(refused.code, "sign_in_failed");
        assert!(refused.message.starts_with("Google didn't finish signing in to Antigravity."), "{}", refused.message);
        assert_eq!(start_login(&launch).await.unwrap().finish("not a code!").await.unwrap_err().code, "invalid");
    }
}
