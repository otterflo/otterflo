//! Where the app points and what it calls this Mac.
//!
//! `OTTERFLO_WEB_URL` and `OTTERFLO_API_URL` choose the Otterflo the app signs in to, at run time
//! or, failing that, when it is built. Debug builds default to the dev stack, release builds to
//! production. The API's address defaults to the web address with `app.` changed to `api.`.

use std::path::{Path, PathBuf};
use std::process::Command;

use url::Url;

/// The bundle identifier, and the prefix of the App Group and Keychain access group.
pub const BUNDLE_ID: &str = "com.otterflo.desktop";

const DEV_WEB_URL: &str = "http://app.otterflo.localhost:4300";
const PROD_WEB_URL: &str = "https://app.otterflo.com";

#[derive(Debug, Clone)]
pub struct Config {
    /// The web app the window loads (dev: `http://app.otterflo.localhost:4300`).
    pub web_url: Url,
    /// The product API (dev: `http://api.otterflo.localhost:4300`).
    pub api_url: Url,
    /// The Mac's name, as people know it: "Priya's MacBook Pro".
    pub device_name: String,
    /// `~/Library/Application Support/com.otterflo.desktop`: accounts (without tokens), drives,
    /// Claude Code connections and the hook's socket.
    pub data_dir: PathBuf,
    /// The person's home folder.
    pub home: PathBuf,
    /// The Apple team id the app was signed with, when it was known at build or run time.
    pub team_id: Option<String>,
    /// The App Group the drive extension shares (`<team>.com.otterflo.desktop`), which is also
    /// the Keychain access group for accounts. Without one, accounts go in the login keychain.
    pub app_group: Option<String>,
}

impl Config {
    pub fn load() -> anyhow::Result<Self> {
        let web_url = pick_url(
            std::env::var("OTTERFLO_WEB_URL").ok(),
            option_env!("OTTERFLO_WEB_URL"),
            if cfg!(debug_assertions) { DEV_WEB_URL } else { PROD_WEB_URL },
        )?;
        let api_url = match pick_optional(std::env::var("OTTERFLO_API_URL").ok(), option_env!("OTTERFLO_API_URL")) {
            Some(value) => parse_base(&value)?,
            None => api_url_for(&web_url)?,
        };
        let home = std::env::home_dir().ok_or_else(|| anyhow::anyhow!("no home folder"))?;
        let data_dir = home.join("Library/Application Support").join(BUNDLE_ID);
        let team_id = pick_optional(std::env::var("OTTERFLO_TEAM_ID").ok(), option_env!("OTTERFLO_TEAM_ID"));
        Ok(Self {
            app_group: team_id.as_ref().map(|team| format!("{team}.{BUNDLE_ID}")),
            team_id,
            web_url,
            api_url,
            device_name: device_name(),
            data_dir,
            home,
        })
    }

    /// The web app's origin, the only one the bridge and navigation allow.
    pub fn web_origin(&self) -> String {
        self.web_url.origin().ascii_serialization()
    }

    /// A page of the web app: `/desktop/setup` → `http://app.otterflo.localhost:4300/desktop/setup`.
    pub fn web_page(&self, path: &str) -> Url {
        self.web_url.join(path).unwrap_or_else(|_| self.web_url.clone())
    }

    /// `~` for paths shown to people: `/Users/priya/Otterflo/Fernway` → `~/Otterflo/Fernway`.
    pub fn tilde(&self, path: &Path) -> String {
        match path.strip_prefix(&self.home) {
            Ok(rest) if rest.as_os_str().is_empty() => "~".to_string(),
            Ok(rest) => format!("~/{}", rest.display()),
            Err(_) => path.display().to_string(),
        }
    }

    /// `Otterflo/<version> (macOS; <device>)`, on every request the app makes itself.
    pub fn user_agent(&self) -> String {
        format!("Otterflo/{} (macOS; {})", env!("CARGO_PKG_VERSION"), self.device_name)
    }
}

fn pick_optional(runtime: Option<String>, built: Option<&str>) -> Option<String> {
    runtime
        .filter(|value| !value.trim().is_empty())
        .or_else(|| built.map(str::to_string).filter(|value| !value.trim().is_empty()))
}

fn pick_url(runtime: Option<String>, built: Option<&str>, fallback: &str) -> anyhow::Result<Url> {
    parse_base(&pick_optional(runtime, built).unwrap_or_else(|| fallback.to_string()))
}

/// An http(s) address with no path, query or fragment.
fn parse_base(value: &str) -> anyhow::Result<Url> {
    let url = Url::parse(value.trim().trim_end_matches('/'))?;
    anyhow::ensure!(matches!(url.scheme(), "http" | "https"), "{value} is not an http(s) address");
    anyhow::ensure!(url.host_str().is_some(), "{value} has no host");
    Ok(url)
}

/// `app.otterflo.com` → `api.otterflo.com`; any other host is its own API.
pub fn api_url_for(web: &Url) -> anyhow::Result<Url> {
    let mut api = web.clone();
    if let Some(rest) = web.host_str().and_then(|host| host.strip_prefix("app.")) {
        api.set_host(Some(&format!("api.{rest}")))?;
    }
    api.set_path("/");
    Ok(api)
}

/// The Mac's name from System Settings › General › Sharing, else its host name.
fn device_name() -> String {
    let from = |program: &str, args: &[&str]| {
        Command::new(program)
            .args(args)
            .output()
            .ok()
            .filter(|out| out.status.success())
            .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_string())
            .filter(|name| !name.is_empty())
    };
    let name = from("/usr/sbin/scutil", &["--get", "ComputerName"]).or_else(|| from("/bin/hostname", &["-s"]));
    clean_device_name(name.as_deref().unwrap_or(""))
}

/// A device name the API takes (contracts/desktop.md, "Signing in"): no control characters and
/// nothing that reorders text, trimmed, 1 to 64 characters.
pub fn clean_device_name(name: &str) -> String {
    let reorders = |c: char| matches!(c, '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{2028}' | '\u{2029}' | '\u{061C}');
    let kept: String = name.chars().filter(|&c| !reorders(c)).map(|c| if c.is_control() { ' ' } else { c }).collect();
    let trimmed: String = kept.trim().chars().take(64).collect();
    let trimmed = trimmed.trim_end().to_string();
    if trimmed.is_empty() { "this Mac".to_string() } else { trimmed }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn api_url_follows_the_web_url() {
        let dev = Url::parse("http://app.otterflo.localhost:4300").unwrap();
        assert_eq!(api_url_for(&dev).unwrap().as_str(), "http://api.otterflo.localhost:4300/");
        let prod = Url::parse("https://app.otterflo.com").unwrap();
        assert_eq!(api_url_for(&prod).unwrap().as_str(), "https://api.otterflo.com/");
        let other = Url::parse("http://localhost:4301").unwrap();
        assert_eq!(api_url_for(&other).unwrap().as_str(), "http://localhost:4301/");
    }

    #[test]
    fn device_names_fit_the_api() {
        assert_eq!(clean_device_name("Priya's MacBook Pro"), "Priya's MacBook Pro");
        assert_eq!(clean_device_name(" Priya\u{202E}'s\nMac "), "Priya's Mac");
        assert_eq!(clean_device_name(""), "this Mac");
        assert_eq!(clean_device_name(&"x".repeat(80)).chars().count(), 64);
    }

    #[test]
    fn runtime_values_win_and_blanks_are_ignored() {
        assert_eq!(pick_optional(Some("a".into()), Some("b")), Some("a".into()));
        assert_eq!(pick_optional(Some(" ".into()), Some("b")), Some("b".into()));
        assert_eq!(pick_optional(None, None), None);
        assert!(parse_base("ftp://example.com").is_err());
        assert_eq!(pick_url(None, None, DEV_WEB_URL).unwrap().origin().ascii_serialization(), DEV_WEB_URL);
    }
}
