//! Antigravity on the person's own Google plan (contracts/desktop.md, "Antigravity"; decided
//! 2026-11-28: "build it like how t3 code uses it"). The app runs Google's own `agy acp`, as T3
//! Code does, for chats the person types and watches on their own Mac:
//!
//! - [`install`]: Install downloads Google's official `agy`, pinned by version and hash, into the
//!   app's own folder. It updates only when Otterflo's pin changes, never by itself. A path to the
//!   person's own `agy` overrides it.
//! - [`auth`]: sign-in, in a private profile per Otterflo account (`--gemini-dir`), started only
//!   by the person's click: `agy acp --login` with the code they paste. `agy` keeps the Google
//!   tokens in that profile. **Otterflo's code never opens, reads, copies, logs or forwards
//!   them**, and they never leave the Mac: no code here names the token file.
//! - [`browser`]: the `BROWSER` helper that catches Google's sign-in link, so `agy` never opens a
//!   browser of its own and a run never starts a sign-in.
//! - [`history`]: what `agy`'s own session log says about a turn Google turned down (a 429 is
//!   reported as a chat message and `end_turn`, not as an error).
//!
//! What a run sends (src/mac_runs): `clientInfo: { name: "otterflo", title: "Otterflo", version }`,
//! Otterflo's own lines only in `_meta.antigravity.systemPrompt.append` (when `agy` advertises it),
//! the person's own words as the prompt, mode `default` (it asks before edits and commands),
//! `--process-per-session` (required for HTTP MCP servers), and never
//! `--dangerously-skip-permissions`.

pub mod auth;
pub mod browser;
pub mod history;
pub mod install;

use std::path::{Path, PathBuf};

use sha2::Digest;

use crate::mac_runs::run::AgentCommand;

/// The app data folder `agy` keeps under `--gemini-dir` (it joins it below that folder).
pub const APP_DATA_DIR: &str = "antigravity-acp";
/// The Google sign-in Otterflo uses: the person's own Google account.
pub const SIGN_IN_METHOD: &str = "oauth-personal";
/// The oldest `agy` that serves every ACP client (1.5.1: "offer every model available to your
/// account to every ACP client"); older ones serve allowlisted editors only.
pub const MIN_VERSION: [u64; 3] = [1, 5, 1];
/// The app's folder for Antigravity, in its data folder.
pub const FOLDER: &str = "antigravity";
/// `agy` 1.5 keeps a Google sign-in in one Keychain entry for every profile unless it believes it
/// runs over SSH; this keeps it in the profile's own folder instead (as T3 Code does).
pub const SSH_CONNECTION: &str = "127.0.0.1 0 127.0.0.1 0";
/// Turns off `agy`'s own updater: Google's troubleshooting page names `true` (the interactive
/// CLI keeps updating itself with `1`). Updates come only with Otterflo's pin.
pub const NO_AUTO_UPDATE: &str = "true";

/// Taken out of the app's environment by prefix, in any letter case: Google's and Antigravity's
/// own settings and keys (`GEMINI_API_KEY`, `GOOGLE_API_KEY`, `GOOGLE_APPLICATION_CREDENTIALS`,
/// `GOOGLE_CLOUD_PROJECT`, `AGY_*`, …), so nothing but the profile's own sign-in is used.
pub const TAKEN_OUT_PREFIXES: [&str; 3] = ["GEMINI_", "GOOGLE_", "AGY_"];

/// Taken out by name, in any letter case: other Google Cloud settings, what the app sets itself,
/// a display (so `agy` never opens a browser of its own), and what a parent Claude Code or Codex
/// session exports, and their keys.
pub const TAKEN_OUT: [&str; 14] = [
    "GCLOUD_PROJECT",
    "CLOUDSDK_CORE_PROJECT",
    "BROWSER",
    "SSH_CONNECTION",
    "TMPDIR",
    "DISPLAY",
    "WAYLAND_DISPLAY",
    "PYTHONUNBUFFERED",
    "ELECTRON_RUN_AS_NODE",
    "CHROME_CRASHPAD_PIPE_NAME",
    "OPENAI_API_KEY",
    "CODEX_API_KEY",
    "CODEX_ACCESS_TOKEN",
    "ANTHROPIC_API_KEY",
];

/// One Otterflo account's private Antigravity profile on this Mac (`--gemini-dir` and
/// `GEMINI_HOME`): `<data folder>/antigravity/profiles/<the account's hash>`. One Google account
/// per profile; there is no switching between them and no pooling.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Profile {
    pub dir: PathBuf,
}

impl Profile {
    pub fn of(data_dir: &Path, user_id: &str) -> Self {
        let hash: String = sha2::Sha256::digest(format!("otterflo-antigravity-profile {user_id}").as_bytes()).iter().take(16).map(|b| format!("{b:02x}")).collect();
        Self { dir: data_dir.join(FOLDER).join("profiles").join(hash) }
    }

    /// `agy`'s own folder in it (`--app-data-dir`).
    pub fn app_data(&self) -> PathBuf {
        self.dir.join(APP_DATA_DIR)
    }

    /// Makes the profile (0700) and its `settings.json`, which names the Google sign-in, as T3
    /// Code writes it, so a session uses the profile's sign-in and a sign-out clears only it.
    /// Nothing else in the profile is written or read here.
    pub fn prepare(&self) -> std::io::Result<()> {
        use std::os::unix::fs::PermissionsExt;
        for dir in [&self.dir, &self.app_data()] {
            std::fs::create_dir_all(dir)?;
            std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
        }
        std::fs::write(self.app_data().join("settings.json"), format!("{{\"auth\":{{\"type\":\"{SIGN_IN_METHOD}\"}}}}\n"))
    }
}

/// What the app keeps of Antigravity, in `antigravity/accounts.json` in its data folder: per
/// Otterflo account, whether the person turned it on (after the notice), when it signed in and
/// the version that answered; and the person's own `agy`, if they named one. Never a token, never
/// an email: `agy` keeps the sign-in itself.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// The person's own `agy`, used instead of the app's copy.
    pub own: Option<String>,
    pub accounts: std::collections::BTreeMap<String, Account>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Account {
    pub enabled: bool,
    /// RFC 3339, when the sign-in was last checked to work; None when signed out.
    pub signed_in_at: Option<String>,
    pub version: Option<String>,
}

impl Settings {
    pub fn file(data_dir: &Path) -> PathBuf {
        data_dir.join(FOLDER).join("accounts.json")
    }

    pub fn load(data_dir: &Path) -> Self {
        std::fs::read_to_string(Self::file(data_dir)).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
    }

    pub fn save(&self, data_dir: &Path) -> std::io::Result<()> {
        let file = Self::file(data_dir);
        if let Some(dir) = file.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let staged = file.with_extension("json.tmp");
        std::fs::write(&staged, serde_json::to_string_pretty(self).unwrap_or_default())?;
        std::fs::rename(staged, file)
    }

    pub fn account(&self, user_id: &str) -> Account {
        self.accounts.get(user_id).cloned().unwrap_or_default()
    }

    /// Turned on and signed in: this account's Mac lists Antigravity.
    pub fn ready(&self, user_id: &str) -> bool {
        let account = self.account(user_id);
        account.enabled && account.signed_in_at.is_some()
    }
}

/// `agy acp --gemini-dir <profile> --app-data-dir antigravity-acp`, then `extra`.
pub fn args(profile: &Profile, extra: &[&str]) -> Vec<String> {
    let mut args = vec!["acp".to_string(), "--gemini-dir".into(), profile.dir.display().to_string(), "--app-data-dir".into(), APP_DATA_DIR.into()];
    args.extend(extra.iter().map(|arg| arg.to_string()));
    args
}

/// Whether the app takes a variable out of `agy`'s environment.
pub fn taken_out(name: &str) -> bool {
    let upper = name.to_ascii_uppercase();
    TAKEN_OUT_PREFIXES.iter().any(|prefix| upper.starts_with(prefix))
        || TAKEN_OUT.contains(&upper.as_str())
        || crate::mac_runs::agents::CLAUDE_TAKEN_OUT.contains(&upper.as_str())
}

/// `agy`'s whole environment: the app's own (`base`) without what [`taken_out`] names, then the
/// profile (`GEMINI_HOME`), file storage for its sign-in (`AGY_ACP_FORCE_FILE_STORAGE=1` and
/// `SSH_CONNECTION`), no self-update, the `BROWSER` helper, a temporary folder of the process's
/// own (`agy` unpacks itself there on every start) and the login shell's `PATH`.
pub fn environment(base: impl IntoIterator<Item = (String, String)>, profile: &Profile, browser: &Path, tmp: &Path, path_var: Option<&str>) -> Vec<(String, String)> {
    let mut env: Vec<(String, String)> = base.into_iter().filter(|(name, _)| !taken_out(name) && !(path_var.is_some() && name == "PATH")).collect();
    env.extend([
        ("GEMINI_HOME".to_string(), profile.dir.display().to_string()),
        ("AGY_ACP_FORCE_FILE_STORAGE".to_string(), "1".to_string()),
        ("AGY_CLI_DISABLE_AUTO_UPDATE".to_string(), NO_AUTO_UPDATE.to_string()),
        ("SSH_CONNECTION".to_string(), SSH_CONNECTION.to_string()),
        ("BROWSER".to_string(), browser.display().to_string()),
        ("PYTHONUNBUFFERED".to_string(), "1".to_string()),
        ("TMPDIR".to_string(), format!("{}/", tmp.display())),
    ]);
    if let Some(path) = path_var {
        env.push(("PATH".to_string(), path.to_string()));
    }
    env
}

/// How a run starts `agy`: `agy acp --gemini-dir <profile> --app-data-dir antigravity-acp
/// --process-per-session`, with [`environment`] as its whole environment. Never
/// `--dangerously-skip-permissions`.
pub fn run_command(agy: &Path, profile: &Profile, browser: &Path, tmp: &Path, path_var: Option<&str>) -> AgentCommand {
    AgentCommand {
        program: agy.to_path_buf(),
        args: args(profile, &["--process-per-session"]),
        env: environment(std::env::vars(), profile, browser, tmp, path_var),
        remove: Vec::new(),
        inherit: None,
        clear: true,
        temp: None,
    }
}

/// A version as `agy` reports it ("1.5.14", "v1.5.14", "agy_acp_server_1.1.1").
pub fn parse_version(text: &str) -> Option<[u64; 3]> {
    let text = text.trim();
    let text = text.strip_prefix("agy_acp_server_").or_else(|| text.strip_prefix('v')).unwrap_or(text);
    let mut parts = text.split(['.', '-', '+', ' ']);
    let mut next = || parts.next()?.parse::<u64>().ok();
    Some([next()?, next()?, next()?])
}

/// D19's line for an `agy` older than 1.5.1, or one other than the pin, or None.
pub fn version_note(version: Option<&str>, pinned: &str) -> Option<String> {
    let version = version?;
    let parsed = parse_version(version)?;
    if parsed < MIN_VERSION {
        return Some(format!("agy {version} is older than 1.5.1, which serves every ACP client. Update it, or use Otterflo's copy (Install)."));
    }
    (parse_version(pinned) != Some(parsed)).then(|| format!("Your own agy {version} runs here. Otterflo checks Antigravity with {pinned}."))
}

/// The person's own `agy`, to use instead of the app's copy: an executable named `agy` or
/// `antigravity`, by its absolute path.
pub fn own_agy(path: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(path.trim());
    let named = path.file_name().and_then(|name| name.to_str()).is_some_and(|name| matches!(name, "agy" | "antigravity"));
    if !path.is_absolute() || !named {
        return Err("Pick your own agy by its full path, such as /Users/alex/.local/bin/agy.".into());
    }
    if crate::claude_code::adapter_install::which_in(&path.parent().map(|p| p.display().to_string()).unwrap_or_default(), path.file_name().and_then(|n| n.to_str()).unwrap_or("agy")).is_none() {
        return Err(format!("There is no agy program at {}.", path.display()));
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()
    }

    #[test]
    fn keeps_one_private_profile_per_otterflo_account() {
        let data = Path::new("/Users/alex/Library/Application Support/com.otterflo.desktop");
        let alex = Profile::of(data, "user-alex");
        assert!(alex.dir.starts_with(data.join("antigravity/profiles")));
        assert_eq!(alex, Profile::of(data, "user-alex"));
        assert_ne!(alex, Profile::of(data, "user-sam"));
        assert_eq!(alex.app_data(), alex.dir.join("antigravity-acp"));
        assert_eq!(
            args(&alex, &["--process-per-session"]),
            vec!["acp", "--gemini-dir", &alex.dir.display().to_string(), "--app-data-dir", "antigravity-acp", "--process-per-session"]
        );
        assert!(!args(&alex, &["--process-per-session"]).iter().any(|arg| arg.contains("dangerously")));
    }

    #[test]
    fn writes_only_the_profiles_settings_naming_the_google_sign_in() {
        let dir = tempfile::tempdir().unwrap();
        let profile = Profile::of(dir.path(), "user-alex");
        profile.prepare().unwrap();
        let names: Vec<String> = std::fs::read_dir(profile.app_data()).unwrap().map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(names, vec!["settings.json"]);
        assert_eq!(std::fs::read_to_string(profile.app_data().join("settings.json")).unwrap(), "{\"auth\":{\"type\":\"oauth-personal\"}}\n");
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&profile.dir).unwrap().permissions().mode() & 0o777, 0o700);
    }

    #[test]
    fn gives_agy_a_clean_environment_variable_by_variable() {
        let profile = Profile { dir: PathBuf::from("/data/antigravity/profiles/abc") };
        let base = pairs(&[
            ("HOME", "/Users/alex"),
            ("PATH", "/usr/bin"),
            ("LANG", "en_US.UTF-8"),
            ("GEMINI_API_KEY", "AIza-secret"),
            ("GOOGLE_API_KEY", "AIza-secret"),
            ("GOOGLE_APPLICATION_CREDENTIALS", "/tmp/sa.json"),
            ("google_cloud_project", "acme"),
            ("AGY_ACP_ENABLE_OAUTH", "1"),
            ("AGY_CLI_DISABLE_AUTO_UPDATE", "0"),
            ("GEMINI_HOME", "/Users/alex/.gemini"),
            ("BROWSER", "firefox"),
            ("DISPLAY", ":0"),
            ("SSH_CONNECTION", "10.0.0.2 1 10.0.0.3 22"),
            ("TMPDIR", "/var/folders/x/T/"),
            ("CLAUDECODE", "1"),
            ("CODEX_THREAD_ID", "t"),
            ("OPENAI_API_KEY", "sk-secret"),
        ]);
        let env = environment(base, &profile, Path::new("/var/folders/x/T/otterflo-agy/browser"), Path::new("/var/folders/x/T/otterflo-agy/run-1"), Some("/opt/homebrew/bin:/usr/bin"));
        assert_eq!(
            env,
            pairs(&[
                ("HOME", "/Users/alex"),
                ("LANG", "en_US.UTF-8"),
                ("GEMINI_HOME", "/data/antigravity/profiles/abc"),
                ("AGY_ACP_FORCE_FILE_STORAGE", "1"),
                ("AGY_CLI_DISABLE_AUTO_UPDATE", "true"),
                ("SSH_CONNECTION", "127.0.0.1 0 127.0.0.1 0"),
                ("BROWSER", "/var/folders/x/T/otterflo-agy/browser"),
                ("PYTHONUNBUFFERED", "1"),
                ("TMPDIR", "/var/folders/x/T/otterflo-agy/run-1/"),
                ("PATH", "/opt/homebrew/bin:/usr/bin"),
            ])
        );
        assert!(!format!("{env:?}").contains("secret"));
        let command = run_command(Path::new("/data/antigravity/1.5.14/agy"), &profile, Path::new("/b"), Path::new("/t"), None);
        assert!(command.clear);
        assert_eq!(command.args.last().map(String::as_str), Some("--process-per-session"));
    }

    #[test]
    fn keeps_whether_each_account_turned_it_on_and_signed_in_and_nothing_secret() {
        let dir = tempfile::tempdir().unwrap();
        let mut settings = Settings::load(dir.path());
        assert!(!settings.ready("user-alex"));
        settings.accounts.insert("user-alex".into(), Account { enabled: true, signed_in_at: Some("2026-11-28T15:00:00Z".into()), version: Some("1.5.14".into()) });
        settings.save(dir.path()).unwrap();
        let read = Settings::load(dir.path());
        assert!(read.ready("user-alex") && !read.ready("user-sam"));
        let text = std::fs::read_to_string(Settings::file(dir.path())).unwrap();
        assert!(text.contains("\"signedInAt\"") && !text.contains("token"));
    }

    #[test]
    fn reads_agys_versions_and_says_when_one_is_too_old() {
        assert_eq!(parse_version("1.5.14"), Some([1, 5, 14]));
        assert_eq!(parse_version("agy_acp_server_1.1.1"), Some([1, 1, 1]));
        assert_eq!(parse_version("v1.5.12-beta"), Some([1, 5, 12]));
        assert_eq!(parse_version("next"), None);
        assert_eq!(version_note(Some("1.5.14"), "1.5.14"), None);
        assert!(version_note(Some("1.4.9"), "1.5.14").unwrap().starts_with("agy 1.4.9 is older than 1.5.1"));
        assert_eq!(version_note(Some("1.5.19"), "1.5.14").as_deref(), Some("Your own agy 1.5.19 runs here. Otterflo checks Antigravity with 1.5.14."));
    }

    #[test]
    fn takes_only_an_agy_program_by_its_full_path_as_the_persons_own() {
        let dir = tempfile::tempdir().unwrap();
        let agy = dir.path().join("agy");
        std::fs::write(&agy, "#!/bin/sh\n").unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&agy, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(own_agy(&agy.display().to_string()).unwrap(), agy);
        assert!(own_agy("agy").is_err());
        assert!(own_agy("/usr/bin/python3").is_err());
        assert!(own_agy(&dir.path().join("antigravity").display().to_string()).unwrap_err().starts_with("There is no agy program"));
    }
}
