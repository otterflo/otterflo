//! The storage key (`contracts/object-storage.md`, "The key file" and "Keys"): its versions, the
//! file that holds them, and every key derived from it. All derivations are HKDF-SHA256 and
//! HMAC-SHA256 from aws-lc-rs.

use std::collections::BTreeMap;
use std::fmt;
use std::io::Write;
use std::path::{Path, PathBuf};

use aws_lc_rs::hkdf::{HKDF_SHA256, KeyType, Prk, Salt};
use aws_lc_rs::hmac;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use chrono::{DateTime, SecondsFormat, SubsecRound, Utc};
use otterflo_chunk::Hash;
use uuid::Uuid;

use super::format::ObjectKey;

/// The format line every key file starts with.
const FORMAT: &str = "otterflo-storage-key 1";

const CONTENT_SALT: &[u8] = b"otterflo/storage/v1/content";
const NAMES_SALT: &[u8] = b"otterflo/storage/v1/names";
const OBJECT_SALT: &[u8] = b"otterflo/storage/v1/object";
const CHUNK_INFO: &[u8] = b"otterflo/storage/v1/chunk";

const HEADER: &str = "\
# Otterflo storage key. Keep a copy outside this server (a password manager or an offline copy):
# without it, nobody can read the files in storage, not this server, not Otterflo Cloud.
# docs/self-hosting/storage.md says how to back it up, rotate it and drop old versions.
";

/// 32 bytes of HKDF output.
struct Len32;

impl KeyType for Len32 {
    fn len(&self) -> usize {
        32
    }
}

fn expand(prk: &Prk, info: &[u8]) -> [u8; 32] {
    let mut out = [0u8; 32];
    prk.expand(&[info], Len32)
        .expect("32 bytes is within HKDF's limit")
        .fill(&mut out)
        .expect("32 bytes is within HKDF's limit");
    out
}

fn hkdf(ikm: &[u8], salt: &[u8], info: &[u8]) -> [u8; 32] {
    expand(&Salt::new(HKDF_SHA256, salt).extract(ikm), info)
}

/// HKDF-Extract (RFC 5869, section 2.2): `HMAC-SHA256(salt, ikm)`. Kept as bytes for the name
/// secret, so names outlive version 1's key.
fn extract(ikm: &[u8], salt: &[u8]) -> [u8; 32] {
    let tag = hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256, salt), ikm);
    tag.as_ref().try_into().expect("SHA-256 is 32 bytes")
}

/// Now, to the second: what the key file keeps.
fn now() -> DateTime<Utc> {
    Utc::now().trunc_subsecs(0)
}

fn random_key() -> anyhow::Result<[u8; 32]> {
    let mut key = [0u8; 32];
    aws_lc_rs::rand::fill(&mut key).map_err(|_| anyhow::anyhow!("no secure random source"))?;
    Ok(key)
}

/// One version of the storage key.
#[derive(Clone, PartialEq, Eq)]
pub struct Version {
    pub key: [u8; 32],
    pub made: DateTime<Utc>,
}

/// The storage key: every version, and the name secret.
#[derive(Clone, PartialEq, Eq)]
pub struct StorageKey {
    names: [u8; 32],
    versions: BTreeMap<u32, Version>,
}

/// Never shows a key.
impl fmt::Debug for StorageKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("StorageKey")
            .field("versions", &self.versions.keys().collect::<Vec<_>>())
            .finish_non_exhaustive()
    }
}

impl StorageKey {
    /// A new key with version 1.
    pub fn generate() -> anyhow::Result<Self> {
        Ok(Self::with_first_version(random_key()?, now()))
    }

    /// A key whose version 1 is `key`. For tests and for keys made elsewhere; [`generate`]
    /// makes a random one.
    ///
    /// [`generate`]: Self::generate
    pub fn with_first_version(key: [u8; 32], made: DateTime<Utc>) -> Self {
        Self {
            names: extract(&key, NAMES_SALT),
            versions: BTreeMap::from([(1, Version { key, made })]),
        }
    }

    /// The version new objects are sealed with: the highest.
    pub fn current(&self) -> u32 {
        *self
            .versions
            .keys()
            .next_back()
            .expect("a key has a version")
    }

    /// Every version, oldest first.
    pub fn versions(&self) -> impl Iterator<Item = (u32, &Version)> {
        self.versions.iter().map(|(v, version)| (*v, version))
    }

    /// Every version, newest first.
    pub fn newest_first(&self) -> Vec<u32> {
        self.versions.keys().rev().copied().collect()
    }

    pub fn has(&self, version: u32) -> bool {
        self.versions.contains_key(&version)
    }

    /// Adds the next version and returns it.
    pub fn rotate(&mut self) -> anyhow::Result<u32> {
        let next = self.current() + 1;
        self.versions.insert(
            next,
            Version {
                key: random_key()?,
                made: now(),
            },
        );
        Ok(next)
    }

    /// Removes an old version. The current one stays.
    pub fn drop_version(&mut self, version: u32) -> anyhow::Result<()> {
        if !self.has(version) {
            anyhow::bail!("the storage key has no version {version}");
        }
        if version == self.current() {
            anyhow::bail!(
                "version {version} is the current storage key version: run `otterflo-storage key \
                 rotate` first, then `otterflo-storage rekey --from {version}`"
            );
        }
        self.versions.remove(&version);
        Ok(())
    }

    fn version_key(&self, version: u32) -> Option<&[u8; 32]> {
        self.versions.get(&version).map(|v| &v.key)
    }

    /// The workspace's content key for `version`.
    fn content_key(&self, version: u32, workspace: Uuid) -> Option<[u8; 32]> {
        let info = format!("otterflo/storage/v1/content/{workspace}");
        Some(hkdf(
            self.version_key(version)?,
            CONTENT_SALT,
            info.as_bytes(),
        ))
    }

    /// The key that seals one chunk with `version`.
    pub fn chunk_key(&self, version: u32, workspace: Uuid, hash: &Hash) -> Option<ObjectKey> {
        let content = self.content_key(version, workspace)?;
        Some(ObjectKey::new(&hkdf(&content, hash.as_bytes(), CHUNK_INFO)))
    }

    /// The key that seals an object outside `ws/` (the probe, key checks) with `version`.
    pub fn object_key(&self, version: u32, path: &str) -> Option<ObjectKey> {
        let info = format!("otterflo/storage/v1/object/{path}");
        Some(ObjectKey::new(&hkdf(
            self.version_key(version)?,
            OBJECT_SALT,
            info.as_bytes(),
        )))
    }

    /// The name a chunk is stored under: `hex(HMAC-SHA256(name key, hash))`.
    pub fn chunk_name(&self, workspace: Uuid, hash: &Hash) -> String {
        let info = format!("otterflo/storage/v1/names/{workspace}");
        let name_key = expand(
            &Prk::new_less_safe(HKDF_SHA256, &self.names),
            info.as_bytes(),
        );
        let tag = hmac::sign(
            &hmac::Key::new(hmac::HMAC_SHA256, &name_key),
            hash.as_bytes(),
        );
        crate::db::hex(tag.as_ref())
    }

    /// The key file's text.
    pub fn to_text(&self) -> String {
        let mut text = String::from(HEADER);
        text.push_str(FORMAT);
        text.push('\n');
        text.push_str(&format!("names {}\n", STANDARD.encode(self.names)));
        for (version, entry) in &self.versions {
            text.push_str(&format!(
                "key {version} {} {}\n",
                entry.made.to_rfc3339_opts(SecondsFormat::Secs, true),
                STANDARD.encode(entry.key)
            ));
        }
        text
    }

    /// Reads a key file's text. The error names the line at fault.
    pub fn parse(text: &str) -> Result<Self, String> {
        let mut lines = text
            .lines()
            .enumerate()
            .map(|(i, line)| (i + 1, line.trim()))
            .filter(|(_, line)| !line.is_empty() && !line.starts_with('#'));
        match lines.next() {
            Some((_, line)) if line == FORMAT => {}
            Some((n, _)) => return Err(format!("line {n}: the file must start with `{FORMAT}`")),
            None => return Err("the file is empty".into()),
        }
        let bytes = |n: usize, value: &str| -> Result<[u8; 32], String> {
            STANDARD
                .decode(value)
                .ok()
                .and_then(|bytes| <[u8; 32]>::try_from(bytes).ok())
                .ok_or_else(|| format!("line {n}: not 32 bytes in base64"))
        };
        let mut names = None;
        let mut versions = BTreeMap::new();
        for (n, line) in lines {
            let parts: Vec<&str> = line.split_whitespace().collect();
            match parts.as_slice() {
                ["names", value] if names.is_none() => names = Some(bytes(n, value)?),
                ["names", _] => return Err(format!("line {n}: a second `names` line")),
                ["key", version, made, value] => {
                    let version: u32 =
                        version.parse().ok().filter(|v| *v >= 1).ok_or_else(|| {
                            format!("line {n}: the version is a whole number from 1")
                        })?;
                    let made = DateTime::parse_from_rfc3339(made)
                        .map_err(|_| format!("line {n}: `{made}` isn't a time (RFC 3339)"))?
                        .with_timezone(&Utc);
                    let entry = Version {
                        key: bytes(n, value)?,
                        made,
                    };
                    if versions.insert(version, entry).is_some() {
                        return Err(format!("line {n}: version {version} appears twice"));
                    }
                }
                _ => {
                    return Err(format!(
                        "line {n}: expected `names <base64>` or `key <version> <time> <base64>`"
                    ));
                }
            }
        }
        let names = names.ok_or("no `names` line")?;
        if versions.is_empty() {
            return Err("no `key` line".into());
        }
        if let Some(first) = versions.get(&1)
            && extract(&first.key, NAMES_SALT) != names
        {
            return Err(
                "the `names` line doesn't belong to version 1's key: the file was edited".into(),
            );
        }
        Ok(Self { names, versions })
    }
}

/// Why a key file couldn't be used. Each message names `STORAGE_ENCRYPTION_KEY_FILE`.
#[derive(Debug, thiserror::Error)]
pub enum KeyFileError {
    #[error("STORAGE_ENCRYPTION_KEY_FILE ({}) doesn't exist", .0.display())]
    Missing(PathBuf),
    #[error(
        "can't read STORAGE_ENCRYPTION_KEY_FILE ({path}): {err}. The storage service's user must \
         be able to read it (mode 600)",
        path = .0.display(),
        err = .1
    )]
    Unreadable(PathBuf, std::io::Error),
    #[error(
        "STORAGE_ENCRYPTION_KEY_FILE ({path}) isn't a storage key file: {why}",
        path = .0.display(),
        why = .1
    )]
    Malformed(PathBuf, String),
    #[error("STORAGE_ENCRYPTION_KEY_FILE ({}) already exists: it is kept as it is", .0.display())]
    Exists(PathBuf),
    #[error(
        "can't write STORAGE_ENCRYPTION_KEY_FILE ({path}): {err}",
        path = .0.display(),
        err = .1
    )]
    Unwritable(PathBuf, std::io::Error),
}

/// Reads the key file at `path`.
pub fn load(path: &Path) -> Result<StorageKey, KeyFileError> {
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            return Err(KeyFileError::Missing(path.to_path_buf()));
        }
        Err(err) => return Err(KeyFileError::Unreadable(path.to_path_buf(), err)),
    };
    warn_if_open(path);
    StorageKey::parse(&text).map_err(|why| KeyFileError::Malformed(path.to_path_buf(), why))
}

#[cfg(unix)]
fn warn_if_open(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    if let Ok(meta) = std::fs::metadata(path)
        && meta.permissions().mode() & 0o077 != 0
    {
        tracing::warn!(
            file = %path.display(),
            "STORAGE_ENCRYPTION_KEY_FILE can be read by other users of this machine: chmod 600 it"
        );
    }
}

#[cfg(not(unix))]
fn warn_if_open(_: &Path) {}

/// Writes a new key file (mode 600; its folder is made, mode 700, when missing). Refuses to
/// replace one.
pub fn create(path: &Path, key: &StorageKey) -> Result<(), KeyFileError> {
    if path.exists() {
        return Err(KeyFileError::Exists(path.to_path_buf()));
    }
    write(path, key, true)
}

/// Replaces the key file with `key`, atomically (a new file, then a rename).
pub fn replace(path: &Path, key: &StorageKey) -> Result<(), KeyFileError> {
    write(path, key, false)
}

fn write(path: &Path, key: &StorageKey, new: bool) -> Result<(), KeyFileError> {
    let failed = |err| KeyFileError::Unwritable(path.to_path_buf(), err);
    if let Some(dir) = path.parent().filter(|dir| !dir.as_os_str().is_empty())
        && !dir.exists()
    {
        let mut builder = std::fs::DirBuilder::new();
        builder.recursive(true);
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
        builder.create(dir).map_err(failed)?;
    }
    let temp = path.with_file_name(format!(
        ".{}.{}",
        path.file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("storage-key"),
        Uuid::new_v4().simple()
    ));
    let result = (|| {
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut file = options.open(&temp)?;
        file.write_all(key.to_text().as_bytes())?;
        file.sync_all()?;
        if new {
            // Never over a file that appeared meanwhile.
            std::fs::hard_link(&temp, path)?;
            std::fs::remove_file(&temp)?;
        } else {
            std::fs::rename(&temp, path)?;
        }
        if let Some(dir) = path.parent().filter(|dir| !dir.as_os_str().is_empty()) {
            let _ = std::fs::File::open(dir).and_then(|dir| dir.sync_all());
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    result.map_err(|err: std::io::Error| {
        if err.kind() == std::io::ErrorKind::AlreadyExists {
            KeyFileError::Exists(path.to_path_buf())
        } else {
            failed(err)
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::encryption::format::{open, seal};

    fn fixed() -> StorageKey {
        StorageKey::with_first_version(
            [3; 32],
            DateTime::parse_from_rfc3339("2026-11-28T10:00:00Z")
                .unwrap()
                .with_timezone(&Utc),
        )
    }

    #[test]
    fn the_name_secret_is_hkdf_extract_of_version_1() {
        // HKDF in one step (aws-lc-rs) equals Expand over the stored Extract output: the
        // name key is HKDF-SHA256(version 1, salt, info), as the contract says.
        let key = [3u8; 32];
        let info = b"otterflo/storage/v1/names/0b9c6c1e-0000-4000-8000-000000000000";
        let one_step = hkdf(&key, NAMES_SALT, info);
        let two_steps = expand(
            &Prk::new_less_safe(HKDF_SHA256, &extract(&key, NAMES_SALT)),
            info,
        );
        assert_eq!(one_step, two_steps);
    }

    #[test]
    fn hkdf_matches_rfc_5869() {
        // RFC 5869, test case 1.
        let ikm = [0x0b; 22];
        let salt: Vec<u8> = (0x00..=0x0c).collect();
        let info: Vec<u8> = (0xf0..=0xf9).collect();
        let prk = extract(&ikm, &salt);
        assert_eq!(
            crate::db::hex(&prk),
            "077709362c2e32df0ddc3f0dc47bba6390b6c73bb50f9c3122ec844ad7c2b3e5"
        );
        let okm = hkdf(&ikm, &salt, &info);
        assert_eq!(
            crate::db::hex(&okm),
            "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf"
        );
    }

    #[test]
    fn keys_and_names_differ_per_workspace_chunk_and_version() {
        let mut key = fixed();
        let a: Uuid = "0b9c6c1e-0000-4000-8000-00000000000a".parse().unwrap();
        let b: Uuid = "0b9c6c1e-0000-4000-8000-00000000000b".parse().unwrap();
        let x = Hash::of(b"x");
        let y = Hash::of(b"y");
        let name = key.chunk_name(a, &x);
        assert_eq!(name.len(), 64);
        assert_ne!(name, x.to_hex(), "the store never sees the hash");
        assert_ne!(name, key.chunk_name(b, &x));
        assert_ne!(name, key.chunk_name(a, &y));
        assert_eq!(name, fixed().chunk_name(a, &x), "names are stable");

        let sealed = seal(&key.chunk_key(1, a, &x).unwrap(), 1, b"x");
        assert_eq!(open(|v| key.chunk_key(v, a, &x), &sealed).unwrap(), b"x");
        assert!(open(|v| key.chunk_key(v, b, &x), &sealed).is_err());
        assert!(open(|v| key.chunk_key(v, a, &y), &sealed).is_err());
        assert!(open(|v| key.object_key(v, "otterflo-probe/x"), &sealed).is_err());
        assert!(open(|v| fixed_other().chunk_key(v, a, &x), &sealed).is_err());
        assert!(key.chunk_key(2, a, &x).is_none());
        key.rotate().unwrap();
        let rotated = seal(&key.chunk_key(2, a, &x).unwrap(), 2, b"x");
        assert_ne!(rotated, sealed);
        assert_eq!(name, key.chunk_name(a, &x), "rotating keeps names");
        key.drop_version(1).unwrap();
        assert_eq!(
            name,
            key.chunk_name(a, &x),
            "dropping version 1 keeps names"
        );
    }

    fn fixed_other() -> StorageKey {
        StorageKey::with_first_version([4; 32], Utc::now())
    }

    #[test]
    fn the_key_file_round_trips() {
        let mut key = fixed();
        key.rotate().unwrap();
        let text = key.to_text();
        assert!(text.starts_with("# Otterflo storage key."));
        assert!(text.contains("\notterflo-storage-key 1\nnames "));
        assert!(text.contains(
            "\nkey 1 2026-11-28T10:00:00Z AwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwM=\n"
        ));
        assert_eq!(StorageKey::parse(&text).unwrap(), key);
        assert_eq!(key.current(), 2);
        assert_eq!(key.newest_first(), vec![2, 1]);
        let shown = format!("{key:?}");
        assert!(!shown.contains("AwMD"), "{shown}");
    }

    #[test]
    fn malformed_files_name_the_line() {
        let good = fixed().to_text();
        let cases = [
            (String::new(), "the file is empty"),
            (
                "key 1 x y\n".to_string(),
                "line 1: the file must start with",
            ),
            (good.replace("names ", "name "), "expected `names <base64>`"),
            (good.replace("key 1 ", "key 0 "), "a whole number from 1"),
            (
                good.replace("2026-11-28T10:00:00Z", "yesterday"),
                "isn't a time",
            ),
            (good.replace("AwMD", "AwM"), "not 32 bytes in base64"),
            (
                good.lines()
                    .filter(|l| !l.starts_with("names"))
                    .collect::<Vec<_>>()
                    .join("\n"),
                "no `names` line",
            ),
            (
                good.lines()
                    .filter(|l| !l.starts_with("key"))
                    .collect::<Vec<_>>()
                    .join("\n"),
                "no `key` line",
            ),
            (
                format!("{good}{}", good.lines().last().unwrap()),
                "version 1 appears twice",
            ),
            (
                good.replace(&STANDARD.encode([3u8; 32]), &STANDARD.encode([4u8; 32])),
                "doesn't belong to version 1",
            ),
        ];
        for (text, expected) in cases {
            let err = StorageKey::parse(&text).unwrap_err();
            assert!(err.contains(expected), "{expected}: {err}");
        }
    }

    #[test]
    fn rotating_and_dropping() {
        let mut key = fixed();
        assert!(
            key.drop_version(1)
                .unwrap_err()
                .to_string()
                .contains("rotate")
        );
        assert_eq!(key.rotate().unwrap(), 2);
        assert_eq!(key.rotate().unwrap(), 3);
        key.drop_version(2).unwrap();
        assert_eq!(key.newest_first(), vec![3, 1]);
        assert!(
            key.drop_version(2)
                .unwrap_err()
                .to_string()
                .contains("no version 2")
        );
        // Version 4 follows the current one, even after a drop.
        assert_eq!(key.rotate().unwrap(), 4);
    }

    #[cfg(unix)]
    #[test]
    fn files_are_made_private_and_never_replaced_by_create() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("otterflo-key-{}", Uuid::new_v4()));
        let path = dir.join("nested").join("storage-key");
        let key = StorageKey::generate().unwrap();
        create(&path, &key).unwrap();
        let mode = std::fs::metadata(&path).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
        let dir_mode = std::fs::metadata(path.parent().unwrap())
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(dir_mode & 0o777, 0o700);
        assert_eq!(load(&path).unwrap(), key);
        assert!(matches!(create(&path, &key), Err(KeyFileError::Exists(_))));
        let mut rotated = key.clone();
        rotated.rotate().unwrap();
        replace(&path, &rotated).unwrap();
        assert_eq!(load(&path).unwrap(), rotated);
        assert_eq!(
            std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
        let leftovers: Vec<_> = std::fs::read_dir(path.parent().unwrap())
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(leftovers.len(), 1, "{leftovers:?}");
        assert!(matches!(
            load(&dir.join("missing")),
            Err(KeyFileError::Missing(_))
        ));
        std::fs::write(&path, "garbage").unwrap();
        let err = load(&path).unwrap_err().to_string();
        assert!(
            err.contains("STORAGE_ENCRYPTION_KEY_FILE") && err.contains("line 1"),
            "{err}"
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
