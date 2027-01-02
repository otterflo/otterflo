//! Files that hold keys, by name: what Otterflo never commits for an agent, never uploads from a
//! computer by itself, and offers as a repo's private files (contracts/desktop.md, "Private
//! files"). Names compare without regard to ASCII case. No file is opened here.

/// `.env.<one of these>` is the example that goes into git, not the file with the keys.
const EXAMPLE_ENDS: &[&str] = &[
    "example",
    "sample",
    "template",
    "dist",
    "defaults",
    "schema",
    "test.example",
];
/// Files that hold a sign-in, by their whole name.
const SIGN_INS: &[&str] = &[".npmrc", ".pypirc", ".netrc", "_netrc", ".git-credentials"];
/// SSH's private keys, by their whole name (their `.pub` is public).
const SSH_KEYS: &[&str] = &["id_rsa", "id_dsa", "id_ecdsa", "id_ed25519"];
/// Certificates and keys, by their end. `.key` is a Keynote document too: see [`is_key_document`].
const KEY_ENDS: &[&str] = &[".pem", ".p12", ".pfx", ".jks", ".keystore", ".ppk", ".key"];
/// Words in a file's name that say its keys are the live ones.
const LIVE_WORDS: &[&str] = &["prod", "production", "live"];

/// What a private file is, for the word beside it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PrivateKind {
    /// `.env` and its like: `KEY=value` lines.
    Env,
    /// A sign-in for a package registry or a git host.
    SignIn,
    /// A certificate or a private key.
    Certificate,
    /// A service account's or an app's key, as a file.
    ServiceKey,
    /// Anything else: settings of this computer's own.
    Settings,
}

impl PrivateKind {
    pub fn name(self) -> &'static str {
        match self {
            Self::Env => "env",
            Self::SignIn => "signIn",
            Self::Certificate => "certificate",
            Self::ServiceKey => "serviceKey",
            Self::Settings => "settings",
        }
    }
}

fn file_name(path: &str) -> String {
    path.rsplit(['/', '\\'])
        .next()
        .unwrap_or(path)
        .to_ascii_lowercase()
}

/// `.env`, `.env.local`, `.envrc`; not `.env.example`.
fn is_env(name: &str) -> bool {
    match name.strip_prefix(".env") {
        Some("" | "rc") => true,
        Some(rest) => rest.strip_prefix('.').is_some_and(|end| {
            !EXAMPLE_ENDS
                .iter()
                .any(|example| end == *example || end.ends_with(&format!(".{example}")))
        }),
        None => false,
    }
}

/// Whether a file holds keys, as its name says. The narrow list: a file on it is never committed
/// for an agent when it is new to the repo, whatever is in it.
pub fn is_private_file(path: &str) -> bool {
    let name = file_name(path);
    is_env(&name)
        || SIGN_INS.contains(&name.as_str())
        || SSH_KEYS.contains(&name.as_str())
        || KEY_ENDS
            .iter()
            .any(|end| name.len() > end.len() && name.ends_with(end))
}

/// A file whose name ends in `.key` alone says it is on the list: a private key, or a Keynote
/// document. Where people keep documents, such as a synced folder, it isn't taken for a key.
pub fn is_key_document(path: &str) -> bool {
    file_name(path).ends_with(".key")
}

/// What a private file is, by its name. None: its name doesn't say it holds anything private.
/// The wide list, for what is offered: `service-account.json`, `secrets.yml`, `prod.tfvars` and
/// settings for one computer (`config/local.json`) are on it too.
pub fn private_kind(path: &str) -> Option<PrivateKind> {
    let name = file_name(path);
    if is_env(&name) || name == ".dev.vars" || name.starts_with(".dev.vars.") {
        return Some(PrivateKind::Env);
    }
    if SIGN_INS.contains(&name.as_str()) {
        return Some(PrivateKind::SignIn);
    }
    if is_private_file(&name)
        || [".crt", ".cer", ".der", ".p8"]
            .iter()
            .any(|end| name.ends_with(end))
    {
        return Some(PrivateKind::Certificate);
    }
    let (stem, end) = name.rsplit_once('.').unwrap_or((&name, ""));
    let data = [
        "json",
        "yml",
        "yaml",
        "toml",
        "ini",
        "conf",
        "cfg",
        "properties",
        "xml",
        "plist",
        "tfvars",
        "auto",
        "",
    ]
    .contains(&end);
    if !data {
        return None;
    }
    let words: Vec<&str> = stem
        .split(['-', '_', '.', ' '])
        .filter(|word| !word.is_empty())
        .collect();
    let has = |word: &str| words.contains(&word);
    if (has("service") && has("account"))
        || has("serviceaccount")
        || has("serviceaccountkey")
        || has("credentials")
        || has("credential")
        || has("secrets")
        || has("secret")
        || has("keyfile")
    {
        return Some(PrivateKind::ServiceKey);
    }
    if stem == "google-services" || stem == "googleservice-info" {
        return Some(PrivateKind::ServiceKey);
    }
    // `example.tfvars` is the one in git; one git skips has values of its own.
    if end == "tfvars" || has("local") || has("override") {
        return Some(PrivateKind::Settings);
    }
    None
}

/// Whether a file's name says its keys are the live ones: `.env.production`, `prod.tfvars`.
pub fn is_live(path: &str) -> bool {
    file_name(path)
        .split(['.', '-', '_'])
        .any(|word| LIVE_WORDS.contains(&word))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_that_hold_keys_are_known_by_name() {
        for path in [
            ".env",
            ".ENV",
            ".env.local",
            "apps/web/.env.production",
            "apps\\web\\.env",
            ".envrc",
            "certs/dev.pem",
            "server.key",
            "cert.p12",
            "id_ed25519",
            ".npmrc",
            "deploy/.netrc",
            ".git-credentials",
        ] {
            assert!(is_private_file(path), "{path}");
            assert!(private_kind(path).is_some(), "{path}");
        }
        for path in [
            ".env.example",
            ".env.sample",
            ".env.local.example",
            ".env.template",
            ".environment",
            "env.ts",
            "src/env.local.ts",
            "id_ed25519.pub",
            "keys.ts",
            ".key",
            "monkey",
            "README.md",
            "package.json",
        ] {
            assert!(!is_private_file(path), "{path}");
            assert_eq!(private_kind(path), None, "{path}");
        }
        assert!(is_key_document("Pitch.key") && !is_key_document("dev.pem"));
    }

    #[test]
    fn what_is_offered_is_wider_and_has_a_kind() {
        for (path, kind) in [
            (".env.local", PrivateKind::Env),
            (".dev.vars", PrivateKind::Env),
            (".npmrc", PrivateKind::SignIn),
            ("certs/dev.pem", PrivateKind::Certificate),
            ("certs/dev.crt", PrivateKind::Certificate),
            ("AuthKey_ACME.p8", PrivateKind::Certificate),
            ("service-account.json", PrivateKind::ServiceKey),
            ("serviceAccountKey.json", PrivateKind::ServiceKey),
            ("config/credentials.json", PrivateKind::ServiceKey),
            ("secrets.yml", PrivateKind::ServiceKey),
            ("GoogleService-Info.plist", PrivateKind::ServiceKey),
            ("config/local.json", PrivateKind::Settings),
            ("docker-compose.override.yml", PrivateKind::Settings),
            ("terraform.tfvars", PrivateKind::Settings),
        ] {
            assert_eq!(private_kind(path), Some(kind), "{path}");
        }
        // Not kept back from a commit by name alone: an agent may well write one.
        assert!(!is_private_file("secrets.yml") && !is_private_file("config/local.json"));
        assert_eq!(private_kind("src/secret.ts"), None);
    }

    #[test]
    fn live_keys_are_told_apart() {
        assert!(
            is_live(".env.production")
                && is_live("prod.tfvars")
                && is_live("apps/api/.env.live.local")
        );
        assert!(!is_live(".env.local") && !is_live("product.json") && !is_live("prod/.env.local"));
    }
}
