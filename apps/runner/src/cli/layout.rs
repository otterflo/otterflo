//! Where a runner installed on a server keeps things (contracts/run-locations.md, "Install"),
//! and its settings as the commands read them: `/etc/otterflo-runner/env` (the systemd unit's
//! `EnvironmentFile`), with the process's own environment winning.
//!
//! | Path | Mode | What |
//! |---|---|---|
//! | `/usr/local/bin/otterflo-runner` | `0755` root | The binary |
//! | `/etc/otterflo-runner/env` | `0600` root | Settings and a team server's model keys |
//! | `/var/lib/otterflo-runner` | `0700` `otterflo-runner` | Its data folder (`RUNNER_DATA_DIR`) |
//! | `…/token` | `0600` | The runner token, `ofrn_…`. Never printed |
//! | `…/runner.json` | `0600` | What the API said the runner is: its id, name, kind and workspace |

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};

pub const BINARY: &str = "/usr/local/bin/otterflo-runner";
pub const ENV_FILE: &str = "/etc/otterflo-runner/env";
pub const INSTALLED_DATA_DIR: &str = "/var/lib/otterflo-runner";
pub const SERVICE: &str = "otterflo-runner.service";
pub const UPDATE_TIMER: &str = "otterflo-runner-update.timer";
/// The workspace view's root helper on a server (`view_helper.rs`).
pub const VIEW_HELPER: &str = "otterflo-view-helper.service";
/// The service's user, in the `docker` group.
pub const RUNNER_USER: &str = "otterflo-runner";
/// The workspace view's daemon on the host.
pub const VIEW_USER: &str = "otterflo-view";

pub const TOKEN_FILE: &str = "token";
pub const IDENTITY_FILE: &str = "runner.json";

/// A runner token: `ofrn_` and 43 characters of base64url (contracts/remote-runners.md, "Tokens").
pub fn is_runner_token(value: &str) -> bool {
    value
        .strip_prefix(crate::config::RUNNER_TOKEN_PREFIX)
        .is_some_and(|rest| {
            rest.len() == 43
                && rest
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
        })
}

/// `KEY=value` lines, as systemd's `EnvironmentFile` reads them: `#` comments, blank lines, and
/// values in matching quotes.
pub fn parse_env_file(text: &str) -> HashMap<String, String> {
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#') && !line.starts_with(';'))
        .filter_map(|line| {
            let (key, value) = line.split_once('=')?;
            let key = key
                .trim()
                .strip_prefix("export ")
                .unwrap_or(key.trim())
                .trim();
            let value = value.trim();
            let value = [('"', '"'), ('\'', '\'')]
                .iter()
                .find_map(|(open, close)| {
                    value
                        .strip_prefix(*open)
                        .and_then(|v| v.strip_suffix(*close))
                })
                .unwrap_or(value);
            (!key.is_empty()).then(|| (key.to_string(), value.to_string()))
        })
        .collect()
}

/// The runner's settings for its commands.
#[derive(Clone, Debug, Default)]
pub struct Settings {
    vars: HashMap<String, String>,
    /// The settings file exists, whether or not it could be read.
    pub installed: bool,
    /// It exists and this user can't read it (not root).
    pub unreadable: bool,
    pub env_file: PathBuf,
}

impl Settings {
    /// The settings file (`OTTERFLO_RUNNER_ENV_FILE` names another), then this process's
    /// environment over it.
    pub fn load() -> Settings {
        let process: HashMap<String, String> = std::env::vars().collect();
        let env_file = process
            .get("OTTERFLO_RUNNER_ENV_FILE")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(ENV_FILE));
        Settings::from_parts(&env_file, process)
    }

    pub fn from_parts(env_file: &Path, process: HashMap<String, String>) -> Settings {
        let (mut vars, installed, unreadable) = match std::fs::read_to_string(env_file) {
            Ok(text) => (parse_env_file(&text), true, false),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                (HashMap::new(), false, false)
            }
            Err(_) => (HashMap::new(), true, true),
        };
        vars.extend(process);
        Settings {
            vars,
            installed,
            unreadable,
            env_file: env_file.to_path_buf(),
        }
    }

    pub fn from_vars(vars: HashMap<String, String>) -> Settings {
        Settings {
            vars,
            ..Settings::default()
        }
    }

    /// A setting, with empty values counting as unset.
    pub fn get(&self, name: &str) -> Option<&str> {
        self.vars
            .get(name)
            .map(|v| v.trim())
            .filter(|v| !v.is_empty())
    }

    /// `RUNNER_DATA_DIR`; else `/var/lib/otterflo-runner` on a server the script installed,
    /// else `~/.otterflo-runner`.
    pub fn data_dir(&self) -> PathBuf {
        if let Some(dir) = self.get("RUNNER_DATA_DIR") {
            return PathBuf::from(dir);
        }
        if self.installed {
            return PathBuf::from(INSTALLED_DATA_DIR);
        }
        match self.get("HOME") {
            Some(home) => PathBuf::from(home).join(".otterflo-runner"),
            None => PathBuf::from(INSTALLED_DATA_DIR),
        }
    }

    /// The API's public address: `OTTERFLO_API_URL`, else the one `login` saved.
    pub fn api_url(&self) -> Option<String> {
        self.get("OTTERFLO_API_URL")
            .map(|url| url.trim_end_matches('/').to_string())
            .or_else(|| read_identity(&self.data_dir()).and_then(|id| id.api_url))
    }
}

/// What the API said the runner is when it signed in (`runner.json`).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Identity {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub api_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// `server` (a person's own) or `workspace` (a team's).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workspace_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workspace_name: Option<String>,
}

impl Identity {
    pub fn is_team(&self) -> bool {
        self.kind.as_deref() == Some("workspace")
    }

    pub fn is_personal(&self) -> bool {
        self.kind.as_deref() == Some("server")
    }

    /// "alex-server, your server in Acme" for screens and messages.
    pub fn describe(&self) -> String {
        let name = self.name.as_deref().unwrap_or("This runner");
        let kind = match self.kind.as_deref() {
            Some("server") => "your server",
            Some("workspace") => "a team server",
            Some("mac") => "a Mac",
            _ => "a runner",
        };
        match self.workspace_name.as_deref() {
            Some(workspace) => format!("{name}, {kind} in {workspace}"),
            None => format!("{name}, {kind}"),
        }
    }
}

pub fn read_identity(data_dir: &Path) -> Option<Identity> {
    let bytes = std::fs::read(data_dir.join(IDENTITY_FILE)).ok()?;
    serde_json::from_slice(&bytes).ok()
}

/// The saved runner token, if there is one. A token file other users could read is refused,
/// as ssh refuses such a key.
pub fn read_token(data_dir: &Path) -> Result<Option<String>, String> {
    let path = data_dir.join(TOKEN_FILE);
    let text = match std::fs::read_to_string(&path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("{} can't be read ({error}).", path.display())),
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(&path)
            .map(|m| m.permissions().mode() & 0o777)
            .unwrap_or(0);
        if mode & 0o077 != 0 {
            return Err(format!(
                "{} can be read by other users (mode {mode:04o}), so the runner won't use it. Run `chmod 600 {}`.",
                path.display(),
                path.display()
            ));
        }
    }
    let token = text.trim().to_string();
    if !is_runner_token(&token) {
        return Err(format!(
            "{} doesn't hold a runner token (ofrn_ and 43 more characters).",
            path.display()
        ));
    }
    Ok(Some(token))
}

/// Makes the data folder, `0700`, when it is missing.
pub fn data_folder(dir: &Path) -> Result<(), String> {
    if dir.is_dir() {
        return Ok(());
    }
    crate::remote::store::private_dir(dir)
        .map_err(|error| format!("{} couldn't be made ({error}).", dir.display()))
}

/// Writes a file only its owner reads (`0600`): aside first, then in place, so a crash never
/// leaves half of it. When root writes into a folder someone else owns (the service's), the file
/// goes to that folder's owner, so the service can read it.
pub fn write_private(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let fail = |error: std::io::Error| format!("{} couldn't be written ({error}).", path.display());
    let dir = path.parent().unwrap_or(Path::new("."));
    let aside = dir.join(format!(
        ".{}.new",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("file")
    ));
    let _ = std::fs::remove_file(&aside);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&aside).map_err(fail)?;
    file.write_all(bytes).map_err(fail)?;
    file.sync_all().map_err(fail)?;
    drop(file);
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if let (Ok(folder), Ok(mine)) = (std::fs::metadata(dir), std::fs::metadata(&aside)) {
            if folder.uid() != mine.uid() {
                std::os::unix::fs::chown(&aside, Some(folder.uid()), Some(folder.gid()))
                    .map_err(fail)?;
            }
        }
    }
    std::fs::rename(&aside, path).map_err(fail)
}

/// This machine's short name, for a runner that names no other: "alex-server".
pub fn hostname() -> String {
    let full = std::env::var("HOSTNAME")
        .ok()
        .or_else(|| std::fs::read_to_string("/etc/hostname").ok())
        .or_else(|| {
            std::process::Command::new("uname")
                .arg("-n")
                .output()
                .ok()
                .map(|out| String::from_utf8_lossy(&out.stdout).into_owned())
        })
        .unwrap_or_default();
    let short = full.trim().split('.').next().unwrap_or("").to_string();
    if short.is_empty() {
        "server".into()
    } else {
        short
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    pub fn token() -> String {
        format!("ofrn_{}", "a".repeat(43))
    }

    #[test]
    fn knows_a_runner_token() {
        assert!(is_runner_token(&token()));
        assert!(is_runner_token(&format!("ofrn_{}-_9", "Z".repeat(40))));
        assert!(!is_runner_token(&format!("ofrl_{}", "a".repeat(43))));
        assert!(!is_runner_token(&format!("ofrn_{}", "a".repeat(42))));
        assert!(!is_runner_token(&format!("ofrn_{}/", "a".repeat(42))));
    }

    #[test]
    fn reads_an_env_file_as_systemd_does() {
        let vars = parse_env_file(
            "# settings\n\nOTTERFLO_API_URL=https://api.otterflo.example\nSANDBOX_RUNTIME = \"runsc\"\nexport RUNNER_AUTO_UPDATE='off'\nnot a line\n=x\n",
        );
        assert_eq!(vars["OTTERFLO_API_URL"], "https://api.otterflo.example");
        assert_eq!(vars["SANDBOX_RUNTIME"], "runsc");
        assert_eq!(vars["RUNNER_AUTO_UPDATE"], "off");
        assert_eq!(vars.len(), 3);
    }

    #[test]
    fn picks_the_data_folder_the_way_the_install_does() {
        let dir = std::env::temp_dir().join(format!("otterflo-layout-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let env_file = dir.join("env");
        let home = HashMap::from([("HOME".to_string(), "/home/alex".to_string())]);
        let settings = Settings::from_parts(&env_file, home.clone());
        assert!(!settings.installed);
        assert_eq!(
            settings.data_dir(),
            PathBuf::from("/home/alex/.otterflo-runner")
        );
        std::fs::write(
            &env_file,
            "OTTERFLO_API_URL=https://api.otterflo.example/\n",
        )
        .unwrap();
        let settings = Settings::from_parts(&env_file, home.clone());
        assert!(settings.installed);
        assert_eq!(settings.data_dir(), PathBuf::from(INSTALLED_DATA_DIR));
        assert_eq!(
            settings.api_url().as_deref(),
            Some("https://api.otterflo.example")
        );
        let mut process = home;
        process.insert("RUNNER_DATA_DIR".into(), "/srv/runner".into());
        process.insert("OTTERFLO_API_URL".into(), "https://other.example".into());
        let settings = Settings::from_parts(&env_file, process);
        assert_eq!(settings.data_dir(), PathBuf::from("/srv/runner"));
        assert_eq!(
            settings.api_url().as_deref(),
            Some("https://other.example"),
            "the environment wins"
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn writes_private_files_and_refuses_a_token_others_can_read() {
        let dir = std::env::temp_dir().join(format!("otterflo-token-{}", std::process::id()));
        data_folder(&dir).unwrap();
        assert_eq!(read_token(&dir), Ok(None));
        write_private(&dir.join(TOKEN_FILE), format!("{}\n", token()).as_bytes()).unwrap();
        assert_eq!(read_token(&dir), Ok(Some(token())));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(&dir), 0o700);
            assert_eq!(mode(&dir.join(TOKEN_FILE)), 0o600);
            std::fs::set_permissions(dir.join(TOKEN_FILE), std::fs::Permissions::from_mode(0o644))
                .unwrap();
            let refused = read_token(&dir).unwrap_err();
            assert!(
                refused.contains("can be read by other users (mode 0644)"),
                "{refused}"
            );
            assert!(!refused.contains(&token()), "never prints the token");
        }
        write_private(&dir.join(TOKEN_FILE), b"not a token").unwrap();
        assert!(
            read_token(&dir)
                .unwrap_err()
                .contains("doesn't hold a runner token")
        );
        assert!(!dir.join(".token.new").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn describes_the_runner_it_signed_in_as() {
        let mut identity = Identity {
            name: Some("alex-server".into()),
            kind: Some("server".into()),
            workspace_name: Some("Acme".into()),
            ..Identity::default()
        };
        assert_eq!(identity.describe(), "alex-server, your server in Acme");
        assert!(identity.is_personal() && !identity.is_team());
        identity.kind = Some("workspace".into());
        identity.workspace_name = None;
        assert_eq!(identity.describe(), "alex-server, a team server");
    }
}
