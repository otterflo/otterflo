//! The runner's releases (contracts/run-locations.md, "Install" and "Updates"): what
//! `GET /v1/runner/release` answers, `{ version, assets: [{ arch, url, sha256 }], signature }`,
//! and how a release is checked before anything of it runs. `scripts/install-runner.sh` checks
//! it the same way.
//!
//! **The signature** is Ed25519, base64, over this text (one line each, `\n` after every line,
//! the assets sorted by `arch`):
//!
//! ```text
//! otterflo-runner release
//! version 0.4.0
//! asset arm64 <sha256, 64 lowercase hex>
//! asset x86_64 <sha256>
//! ```
//!
//! So a release's version and each binary's SHA-256 are signed; where it is downloaded from is
//! not. The keys are Otterflo's release keys, built into the binary (`OTTERFLO_RELEASE_KEY` at
//! build time: raw 32-byte public keys in base64, comma-separated) and into the install script.
//! A signature any one of them verifies is enough: while the key is rotated, a release trusts the
//! old key and the new one (otterflo-cloud's `runbooks/release-key.md`). A build without any
//! checks the SHA-256 only, and only when told to (`--allow-unsigned`).

use serde::Deserialize;
use std::path::Path;

/// Otterflo's release keys, set by the release build: comma-separated, any one enough.
pub const RELEASE_KEY: Option<&str> = option_env!("OTTERFLO_RELEASE_KEY");
/// The largest binary a release may carry.
pub const MAX_BINARY_BYTES: u64 = 512 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct Asset {
    /// `x86_64` or `arm64`.
    pub arch: String,
    pub url: String,
    pub sha256: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct Release {
    pub version: String,
    pub assets: Vec<Asset>,
    #[serde(default)]
    pub signature: Option<String>,
}

/// This machine's architecture as releases name it.
pub fn this_arch() -> Option<&'static str> {
    arch_name(std::env::consts::ARCH)
}

pub fn arch_name(machine: &str) -> Option<&'static str> {
    match machine {
        "x86_64" | "amd64" => Some("x86_64"),
        "aarch64" | "arm64" => Some("arm64"),
        _ => None,
    }
}

fn plain_version(version: &str) -> bool {
    !version.is_empty()
        && version.len() <= 40
        && version.starts_with(|c: char| c.is_ascii_digit())
        && version
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || ".-+".contains(c))
}

fn sha256_hex(value: &str) -> bool {
    value.len() == 64
        && value
            .chars()
            .all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c))
}

impl Release {
    /// A release with a plain version, known architectures, SHA-256s and http(s) addresses.
    pub fn parse(bytes: &[u8]) -> Result<Release, String> {
        let release: Release = serde_json::from_slice(bytes)
            .map_err(|error| format!("The release the API named can't be read ({error})."))?;
        if !plain_version(&release.version) {
            return Err("The release the API named has no plain version.".into());
        }
        for asset in &release.assets {
            if arch_name(&asset.arch) != Some(asset.arch.as_str()) {
                return Err(format!(
                    "The release names an unknown architecture, {}.",
                    asset.arch
                ));
            }
            if !sha256_hex(&asset.sha256) {
                return Err(format!(
                    "The release's {} build has no SHA-256 (64 lowercase hex characters).",
                    asset.arch
                ));
            }
            if !(asset.url.starts_with("https://") || asset.url.starts_with("http://")) {
                return Err(format!(
                    "The release's {} build has no http(s) address.",
                    asset.arch
                ));
            }
        }
        let mut arches: Vec<&str> = release.assets.iter().map(|a| a.arch.as_str()).collect();
        arches.sort();
        if arches.windows(2).any(|pair| pair[0] == pair[1]) {
            return Err("The release names one architecture twice.".into());
        }
        Ok(release)
    }

    /// What the release key signs.
    pub fn signed_text(&self) -> String {
        let mut assets: Vec<&Asset> = self.assets.iter().collect();
        assets.sort_by(|a, b| a.arch.cmp(&b.arch));
        let mut text = format!("otterflo-runner release\nversion {}\n", self.version);
        for asset in assets {
            text.push_str(&format!("asset {} {}\n", asset.arch, asset.sha256));
        }
        text
    }

    /// Checks the signature with `key` (a raw Ed25519 public key).
    pub fn verify(&self, key: &[u8]) -> Result<(), String> {
        use aws_lc_rs::signature::{ED25519, UnparsedPublicKey};
        use base64::Engine;
        let signature = self
            .signature
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .ok_or("The release isn't signed.")?;
        let signature = base64::engine::general_purpose::STANDARD
            .decode(signature.trim())
            .map_err(|_| "The release's signature isn't base64.".to_string())?;
        UnparsedPublicKey::new(&ED25519, key)
            .verify(self.signed_text().as_bytes(), &signature)
            .map_err(|_| {
                format!(
                    "The signature of release {} doesn't match Otterflo's release key. Nothing was installed.",
                    self.version
                )
            })
    }

    /// Checks the signature with each of `keys` until one verifies it. Err: none did (or it
    /// isn't signed).
    pub fn verify_any(&self, keys: &[Vec<u8>]) -> Result<(), String> {
        let mut last = Err("No release key to check the signature with.".to_string());
        for key in keys {
            last = self.verify(key);
            if last.is_ok() {
                break;
            }
        }
        last
    }

    pub fn asset(&self, arch: &str) -> Option<&Asset> {
        self.assets.iter().find(|asset| asset.arch == arch)
    }
}

/// Release keys from their comma-separated form (newlines and spaces taken as separators too):
/// each the raw 32-byte Ed25519 public key in base64. Blank: none.
pub fn parse_keys(value: &str) -> Result<Vec<Vec<u8>>, String> {
    use base64::Engine;
    value
        .split(|c: char| c == ',' || c.is_whitespace())
        .filter(|key| !key.is_empty())
        .map(|key| {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(key)
                .map_err(|_| "This build's release key isn't base64.".to_string())?;
            if bytes.len() != 32 {
                return Err("This build's release key isn't an Ed25519 public key.".to_string());
            }
            Ok(bytes)
        })
        .collect()
}

/// The release keys built into this binary: none, one, or (while the key is rotated) several.
pub fn built_in_keys() -> Result<Vec<Vec<u8>>, String> {
    parse_keys(RELEASE_KEY.unwrap_or(""))
}

/// Whether `candidate` is a later version than `current`: dotted numbers, and a version with a
/// pre-release part (`1.2.0-rc.1`) before the same version without one. Pre-release parts are
/// ordered as semver orders them (`rc.10` after `rc.9`), not as text.
pub fn newer(candidate: &str, current: &str) -> bool {
    fn parts(version: &str) -> (Vec<u64>, Option<&str>) {
        let version = version.split('+').next().unwrap_or(version);
        let (core, pre) = match version.split_once('-') {
            Some((core, pre)) => (core, Some(pre)),
            None => (version, None),
        };
        (
            core.split('.')
                .map(|part| part.parse::<u64>().unwrap_or(0))
                .collect(),
            pre,
        )
    }
    let ((mut a, a_pre), (mut b, b_pre)) = (parts(candidate), parts(current));
    let len = a.len().max(b.len());
    a.resize(len, 0);
    b.resize(len, 0);
    match a.cmp(&b) {
        std::cmp::Ordering::Greater => true,
        std::cmp::Ordering::Less => false,
        std::cmp::Ordering::Equal => match (a_pre, b_pre) {
            (None, Some(_)) => true,
            (Some(x), Some(y)) => pre_release_order(x, y) == std::cmp::Ordering::Greater,
            _ => false,
        },
    }
}

/// Semver's order of two pre-release parts (semver.org, item 11): identifier by identifier,
/// numbers as numbers and before words, words as ASCII text, and a shorter list first when the
/// longer one starts with it.
fn pre_release_order(a: &str, b: &str) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    let numeric = |id: &str| !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit());
    let (mut a, mut b) = (a.split('.'), b.split('.'));
    loop {
        let order = match (a.next(), b.next()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(x), Some(y)) => match (numeric(x), numeric(y)) {
                // Without leading zeros, a longer number is a larger one, whatever its size.
                (true, true) => {
                    let (x, y) = (x.trim_start_matches('0'), y.trim_start_matches('0'));
                    x.len().cmp(&y.len()).then_with(|| x.cmp(y))
                }
                (true, false) => Ordering::Less,
                (false, true) => Ordering::Greater,
                (false, false) => x.cmp(y),
            },
        };
        if order != Ordering::Equal {
            return order;
        }
    }
}

/// `GET <api>/v1/runner/release`.
pub async fn fetch(client: &reqwest::Client, api: &str) -> Result<Release, String> {
    let url = format!("{api}/v1/runner/release");
    let response = client
        .get(&url)
        .send()
        .await
        .map_err(|error| format!("The API at {api} can't be reached ({error})."))?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!(
            "The API at {api} answered {} for its runner release.",
            status.as_u16()
        ));
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|error| format!("The API at {api} stopped answering ({error})."))?;
    Release::parse(&bytes)
}

/// Downloads `asset` to `dest` (a new file, `0700`), checking its SHA-256 on the way. A file that
/// doesn't match is removed.
pub async fn download(client: &reqwest::Client, asset: &Asset, dest: &Path) -> Result<(), String> {
    use aws_lc_rs::digest::{Context, SHA256};
    use std::io::Write;
    let fail = |message: String| {
        let _ = std::fs::remove_file(dest);
        Err(message)
    };
    let mut response = match client.get(&asset.url).send().await {
        Ok(response) if response.status().is_success() => response,
        Ok(response) => {
            return fail(format!(
                "The download at {} answered {}.",
                asset.url,
                response.status().as_u16()
            ));
        }
        Err(error) => return fail(format!("The download at {} failed ({error}).", asset.url)),
    };
    let _ = std::fs::remove_file(dest);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o700);
    }
    let mut file = match options.open(dest) {
        Ok(file) => file,
        Err(error) => return Err(format!("{} couldn't be written ({error}).", dest.display())),
    };
    let mut digest = Context::new(&SHA256);
    let mut total: u64 = 0;
    loop {
        let chunk = match response.chunk().await {
            Ok(Some(chunk)) => chunk,
            Ok(None) => break,
            Err(error) => return fail(format!("The download at {} stopped ({error}).", asset.url)),
        };
        total += chunk.len() as u64;
        if total > MAX_BINARY_BYTES {
            return fail(format!(
                "The download at {} is larger than a runner can be.",
                asset.url
            ));
        }
        digest.update(&chunk);
        if let Err(error) = file.write_all(&chunk) {
            return fail(format!("{} couldn't be written ({error}).", dest.display()));
        }
    }
    if let Err(error) = file.sync_all() {
        return fail(format!("{} couldn't be written ({error}).", dest.display()));
    }
    let got: String = digest
        .finish()
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if got != asset.sha256 {
        return fail(format!(
            "The {} build's SHA-256 is {got}, not the release's {}. Nothing was installed.",
            asset.arch, asset.sha256
        ));
    }
    Ok(())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use aws_lc_rs::signature::{Ed25519KeyPair, KeyPair};
    use base64::Engine;

    /// A test key pair from a fixed seed: never Otterflo's.
    pub fn test_key() -> Ed25519KeyPair {
        Ed25519KeyPair::from_seed_unchecked(&[7u8; 32]).unwrap()
    }

    pub fn public_key() -> Vec<u8> {
        test_key().public_key().as_ref().to_vec()
    }

    pub fn sign(release: &mut Release) {
        let signature = test_key().sign(release.signed_text().as_bytes());
        release.signature =
            Some(base64::engine::general_purpose::STANDARD.encode(signature.as_ref()));
    }

    pub fn sha256(bytes: &[u8]) -> String {
        aws_lc_rs::digest::digest(&aws_lc_rs::digest::SHA256, bytes)
            .as_ref()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect()
    }

    fn release() -> Release {
        Release {
            version: "0.4.0".into(),
            assets: vec![
                Asset {
                    arch: "x86_64".into(),
                    url: "https://releases.otterflo.example/0.4.0/otterflo-runner-linux-x86_64"
                        .into(),
                    sha256: sha256(b"x86"),
                },
                Asset {
                    arch: "arm64".into(),
                    url: "https://releases.otterflo.example/0.4.0/otterflo-runner-linux-arm64"
                        .into(),
                    sha256: sha256(b"arm"),
                },
            ],
            signature: None,
        }
    }

    #[test]
    fn signs_the_version_and_each_builds_sha256_in_one_order() {
        let release = release();
        assert_eq!(
            release.signed_text(),
            format!(
                "otterflo-runner release\nversion 0.4.0\nasset arm64 {}\nasset x86_64 {}\n",
                sha256(b"arm"),
                sha256(b"x86")
            )
        );
    }

    #[test]
    fn takes_a_release_signed_with_the_key_and_nothing_else() {
        let mut release = release();
        assert_eq!(
            release.verify(&public_key()),
            Err("The release isn't signed.".into())
        );
        sign(&mut release);
        assert_eq!(release.verify(&public_key()), Ok(()));
        // Another key, a changed version, a changed binary, a moved address.
        let other = Ed25519KeyPair::from_seed_unchecked(&[8u8; 32]).unwrap();
        assert!(release.verify(other.public_key().as_ref()).is_err());
        let mut changed = release.clone();
        changed.version = "0.4.1".into();
        assert!(
            changed
                .verify(&public_key())
                .unwrap_err()
                .contains("doesn't match")
        );
        let mut changed = release.clone();
        changed.assets[0].sha256 = sha256(b"evil");
        assert!(changed.verify(&public_key()).is_err());
        let mut moved = release.clone();
        moved.assets[0].url = "https://mirror.example/otterflo-runner".into();
        assert_eq!(
            moved.verify(&public_key()),
            Ok(()),
            "where it comes from isn't signed"
        );
    }

    /// A key rotation (otterflo-cloud's `runbooks/release-key.md`): a runner trusts the old key
    /// and the new one, so a release signed by either installs.
    #[test]
    fn a_release_signed_by_any_of_the_keys_verifies_and_by_none_is_refused() {
        let old = Ed25519KeyPair::from_seed_unchecked(&[9u8; 32]).unwrap();
        let unknown = Ed25519KeyPair::from_seed_unchecked(&[8u8; 32]).unwrap();
        let encode = |key: &[u8]| base64::engine::general_purpose::STANDARD.encode(key);
        let both = format!(
            "{},{}",
            encode(old.public_key().as_ref()),
            encode(&public_key())
        );
        let keys = parse_keys(&both).unwrap();
        assert_eq!(keys.len(), 2);
        // Signed by the second of the two.
        let mut release = release();
        sign(&mut release);
        assert_eq!(release.verify_any(&keys), Ok(()));
        // Signed by neither.
        let mut stranger = release.clone();
        stranger.signature = Some(encode(
            unknown.sign(stranger.signed_text().as_bytes()).as_ref(),
        ));
        assert!(
            stranger
                .verify_any(&keys)
                .unwrap_err()
                .contains("doesn't match Otterflo's release key")
        );
        assert!(release.verify_any(&[]).is_err());
        // One per line, as release-key.pub holds them, and blank: none.
        assert_eq!(
            parse_keys(&format!(
                "{}\n\n{}\n",
                encode(&public_key()),
                encode(old.public_key().as_ref())
            ))
            .unwrap()
            .len(),
            2
        );
        assert!(parse_keys("").unwrap().is_empty());
        assert!(parse_keys(" , \n").unwrap().is_empty());
        assert!(parse_keys(&format!("{},not-a-key", encode(&public_key()))).is_err());
        assert!(
            parse_keys("AAAA")
                .unwrap_err()
                .contains("isn't an Ed25519 public key")
        );
    }

    #[test]
    fn reads_only_plain_releases() {
        let ok = br#"{"version":"0.4.0","assets":[{"arch":"x86_64","url":"https://r.example/a","sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}],"signature":"c2ln"}"#;
        assert_eq!(Release::parse(ok).unwrap().version, "0.4.0");
        let cases: [(&[u8], &str); 5] = [
            (br#"{"version":"0.4.0; rm -rf /","assets":[]}"#, "no plain version"),
            (br#"{"version":"0.4.0","assets":[{"arch":"mips","url":"https://r/a","sha256":"aa"}]}"#, "unknown architecture"),
            (br#"{"version":"0.4.0","assets":[{"arch":"arm64","url":"https://r/a","sha256":"AA"}]}"#, "no SHA-256"),
            (br#"{"version":"0.4.0","assets":[{"arch":"arm64","url":"file:///etc/passwd","sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]}"#, "no http(s) address"),
            (b"not json", "can't be read"),
        ];
        for (body, says) in cases {
            let error = Release::parse(body).unwrap_err();
            assert!(error.contains(says), "{error}");
        }
    }

    #[test]
    fn compares_versions() {
        assert!(newer("0.4.0", "0.3.9"));
        assert!(newer("0.10.0", "0.9.0"));
        assert!(newer("1.0", "0.99.99"));
        assert!(newer("0.4.0", "0.4.0-rc.1"));
        assert!(newer("0.4.0-rc.2", "0.4.0-rc.1"));
        assert!(!newer("0.4.0", "0.4.0"));
        assert!(!newer("0.4.0-rc.1", "0.4.0"));
        assert!(!newer("0.3.0", "0.4.0"));
        assert!(!newer("0.4.0+build.7", "0.4.0"));
        // Pre-release parts in semver's order, not as text.
        assert!(newer("0.4.0-rc.10", "0.4.0-rc.9"));
        assert!(!newer("0.4.0-rc.9", "0.4.0-rc.10"));
        assert!(newer("0.4.0-rc.1", "0.4.0-beta.11"));
        assert!(newer("0.4.0-alpha.beta", "0.4.0-alpha.1"));
        assert!(newer("0.4.0-alpha.1", "0.4.0-alpha"));
        assert!(!newer("0.4.0-alpha", "0.4.0-alpha.1"));
        assert!(newer(
            "0.4.0-rc.100000000000000000000",
            "0.4.0-rc.99999999999999999999"
        ));
        assert!(!newer("0.4.0-rc.1", "0.4.0-rc.1"));
    }

    #[test]
    fn names_the_architectures_as_releases_do() {
        assert_eq!(arch_name("x86_64"), Some("x86_64"));
        assert_eq!(arch_name("amd64"), Some("x86_64"));
        assert_eq!(arch_name("aarch64"), Some("arm64"));
        assert_eq!(arch_name("riscv64"), None);
        assert!(this_arch().is_some());
    }
}
