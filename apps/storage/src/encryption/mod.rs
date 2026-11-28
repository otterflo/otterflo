//! Encryption of chunks before they leave the server (`contracts/object-storage.md`,
//! "Encryption"): the format (`format.rs`), the storage key and what is derived from it
//! (`keys.rs`), the store layer that seals and opens objects (`store.rs`), and here the settings
//! and the key check the service runs on start.

pub mod format;
pub mod keys;
pub mod store;

use std::path::{Path, PathBuf};
use std::sync::Arc;

use anyhow::bail;
use object_store::path::Path as ObjectPath;
use object_store::{ObjectStoreExt, PutPayload};

use crate::backend::{BackendKind, StorageSettings};
use crate::objects::Objects;
use crate::probe::{self, Step};
use keys::{KeyFileError, StorageKey};
use store::EncryptedStore;

/// Where the storage key is kept unless `STORAGE_ENCRYPTION_KEY_FILE` says otherwise.
pub const DEFAULT_KEY_FILE: &str = "/var/lib/otterflo/storage-key";

/// The variables [`Encryption::from_lookup`] reads.
pub const VARIABLES: &[&str] = &["STORAGE_ENCRYPTION", "STORAGE_ENCRYPTION_KEY_FILE"];

/// Key check objects live under this prefix, one per key version.
pub const KEY_CHECK_PREFIX: &str = "otterflo-key-check";

/// Whether chunks are encrypted, and with which key file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Encryption {
    Off,
    On { key_file: PathBuf },
}

impl Encryption {
    /// `STORAGE_ENCRYPTION` (default `on` with `otterflo-cloud`, `off` otherwise) and
    /// `STORAGE_ENCRYPTION_KEY_FILE`. `get` returns trimmed values, `None` for empty ones.
    pub fn from_lookup(
        get: impl Fn(&str) -> Option<String>,
        backend: BackendKind,
    ) -> anyhow::Result<Self> {
        let on = match get("STORAGE_ENCRYPTION").map(|v| v.to_ascii_lowercase()) {
            None => backend == BackendKind::Cloud,
            Some(value) if value == "on" => true,
            Some(value) if value == "off" => false,
            Some(other) => bail!(
                "STORAGE_ENCRYPTION is on or off (default on with otterflo-cloud, off otherwise): \
                 {other}"
            ),
        };
        if !on {
            return Ok(Self::Off);
        }
        Ok(Self::On {
            key_file: PathBuf::from(
                get("STORAGE_ENCRYPTION_KEY_FILE").unwrap_or_else(|| DEFAULT_KEY_FILE.into()),
            ),
        })
    }

    pub fn is_on(&self) -> bool {
        matches!(self, Self::On { .. })
    }

    pub fn key_file(&self) -> Option<&Path> {
        match self {
            Self::On { key_file } => Some(key_file),
            Self::Off => None,
        }
    }
}

/// `otterflo-key-check/<version>`.
pub fn key_check_path(version: u32) -> ObjectPath {
    ObjectPath::from(format!("{KEY_CHECK_PREFIX}/{version}"))
}

fn key_check_text(version: u32) -> String {
    format!("otterflo storage key check, version {version}\n")
}

/// What the key check does when the key file is missing and the store holds nothing encrypted.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WhenMissing {
    /// Make the key file (the service's first start, `migrate`'s target).
    Make,
    /// Check with a throwaway key, write no key check objects (`otterflo-storage check`).
    Throwaway,
    /// Stop: the command needs the key that is there.
    Refuse,
}

/// The key, after the key check.
pub struct CheckedKey {
    pub key: Arc<StorageKey>,
    /// The key file was missing and has been made now.
    pub made: bool,
    /// The key file was missing and the key is a throwaway one, for the check only.
    pub throwaway: bool,
}

/// A failed key check, in plain words naming `STORAGE_ENCRYPTION_KEY_FILE`.
#[derive(Debug)]
pub struct KeyCheckError {
    pub message: String,
}

impl std::fmt::Display for KeyCheckError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for KeyCheckError {}

fn refuse(message: String) -> anyhow::Error {
    KeyCheckError { message }.into()
}

/// Whether a read says the object isn't there. A key without list permission gets `403` for a
/// missing object on AWS, so that counts as not there too; a real lack of read access fails the
/// storage check right after.
fn absent(err: &object_store::Error) -> bool {
    matches!(
        err,
        object_store::Error::NotFound { .. } | object_store::Error::PermissionDenied { .. }
    )
}

/// The key check (`contracts/object-storage.md`, "The key check"): reads the key file, opens
/// every version's key check object in `raw` (the store underneath the encryption), and writes
/// the ones a version is missing. Makes the key file when it is missing and `raw` holds nothing
/// encrypted, if `missing` says so.
pub async fn check_key(
    key_file: &Path,
    settings: &StorageSettings,
    raw: &Objects,
    missing: WhenMissing,
) -> anyhow::Result<CheckedKey> {
    let place = settings.describe();
    let file = key_file.display();
    let (key, fresh) = match keys::load(key_file) {
        Ok(key) => (key, false),
        Err(KeyFileError::Missing(_)) if missing != WhenMissing::Refuse => {
            (StorageKey::generate()?, true)
        }
        Err(KeyFileError::Missing(_)) => bail!(refuse(format!(
            "STORAGE_ENCRYPTION_KEY_FILE ({file}) is missing. Restore it from its backup, or make \
             one with `otterflo-storage key create` for a new store (docs/self-hosting/storage.md)"
        ))),
        Err(err) => return Err(refuse(err.to_string())),
    };
    let lost = || {
        refuse(format!(
            "STORAGE_ENCRYPTION_KEY_FILE ({file}) is missing, but {place} holds files encrypted \
             with a storage key. Restore the key file from its backup \
             (docs/self-hosting/storage.md). Without it, nobody can read those files"
        ))
    };
    let sealed = EncryptedStore::new(raw.clone(), Arc::new(key.clone()));
    let mut to_write = Vec::new();
    for (version, _) in key.versions() {
        let path = key_check_path(version);
        let read = async { sealed.get(&path).await?.bytes().await }.await;
        match read {
            Ok(text) if text == key_check_text(version).as_bytes() => {}
            Ok(_) if fresh => return Err(lost()),
            Ok(_) => return Err(wrong_key(&place, key_file)),
            Err(err) if store::sealing_error(&err).is_some() => {
                return Err(if fresh {
                    lost()
                } else {
                    wrong_key(&place, key_file)
                });
            }
            Err(err) if absent(&err) => to_write.push(version),
            Err(err) => {
                return Err(
                    probe::store_failure(settings, Step::Read, "a key check object", &err).into(),
                );
            }
        }
    }
    let next = key.current() + 1;
    match raw.head(&key_check_path(next)).await {
        Ok(_) if fresh => return Err(lost()),
        Ok(_) => {
            return Err(refuse(format!(
                "{place} holds files sealed with storage key version {next}, which \
                 STORAGE_ENCRYPTION_KEY_FILE ({file}) doesn't have: is it an older copy? Use the \
                 latest copy of the key file"
            )));
        }
        Err(err) if absent(&err) => {}
        Err(err) => {
            return Err(
                probe::store_failure(settings, Step::Read, "a key check object", &err).into(),
            );
        }
    }
    let throwaway = fresh && missing == WhenMissing::Throwaway;
    if fresh && missing == WhenMissing::Make {
        keys::create(key_file, &key).map_err(|err| refuse(err.to_string()))?;
        tracing::warn!(
            file = %file,
            "made a new storage key. Back it up outside this server now (`otterflo-storage key \
             export`): without it, nobody can read the files in storage"
        );
    }
    if !throwaway {
        for version in to_write {
            sealed
                .put(
                    &key_check_path(version),
                    PutPayload::from(key_check_text(version).into_bytes()),
                )
                .await
                .map_err(|err| {
                    probe::store_failure(settings, Step::Write, "a key check object", &err)
                })?;
        }
    }
    Ok(CheckedKey {
        key: Arc::new(key),
        made: fresh && !throwaway,
        throwaway,
    })
}

fn wrong_key(place: &str, key_file: &Path) -> anyhow::Error {
    refuse(format!(
        "The storage key doesn't open what is stored in {place}. Is STORAGE_ENCRYPTION_KEY_FILE \
         ({}) the file this server used? Restore it from its backup; a new key can't read these \
         files",
        key_file.display()
    ))
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn encryption(vars: &[(&str, &str)], backend: BackendKind) -> anyhow::Result<Encryption> {
        let vars: HashMap<&str, &str> = vars.iter().copied().collect();
        Encryption::from_lookup(|name| vars.get(name).map(|v| v.to_string()), backend)
    }

    #[test]
    fn on_by_default_only_with_otterflo_cloud() {
        assert_eq!(
            encryption(&[], BackendKind::Cloud).unwrap(),
            Encryption::On {
                key_file: DEFAULT_KEY_FILE.into()
            }
        );
        for kind in [
            BackendKind::Local,
            BackendKind::S3,
            BackendKind::R2,
            BackendKind::B2,
        ] {
            assert_eq!(encryption(&[], kind).unwrap(), Encryption::Off);
        }
        assert_eq!(
            encryption(
                &[
                    ("STORAGE_ENCRYPTION", "ON"),
                    ("STORAGE_ENCRYPTION_KEY_FILE", "/srv/key")
                ],
                BackendKind::B2
            )
            .unwrap(),
            Encryption::On {
                key_file: "/srv/key".into()
            }
        );
        assert_eq!(
            encryption(&[("STORAGE_ENCRYPTION", "off")], BackendKind::Cloud).unwrap(),
            Encryption::Off
        );
        let err = encryption(&[("STORAGE_ENCRYPTION", "yes")], BackendKind::S3).unwrap_err();
        assert!(err.to_string().contains("on or off"), "{err}");
    }
}
