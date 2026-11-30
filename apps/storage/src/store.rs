//! Object storage as the service uses it: the backend (`backend.rs`, and `cloud.rs` for
//! `otterflo-cloud`), the encryption layer when `STORAGE_ENCRYPTION` is on (`encryption/`), and
//! the checks that run before the service starts (`contracts/object-storage.md`).

use std::sync::Arc;
use std::time::Duration;

use anyhow::bail;
use object_store::ObjectStoreExt;
use sqlx::PgPool;
use uuid::Uuid;

use crate::backend::{self, StorageSettings, Tuning};
use crate::cloud::{self, Credentials};
use crate::encryption::store::EncryptedStore;
use crate::encryption::{self, Encryption, WhenMissing, keys::StorageKey};
use crate::objects::{Objects, chunk_path};
use crate::probe;

/// Where chunks are kept, and whether they are encrypted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Storage {
    pub backend: StorageSettings,
    pub encryption: Encryption,
}

impl Storage {
    pub fn from_env() -> anyhow::Result<Self> {
        Self::from_lookup(|name| std::env::var(name).ok())
    }

    /// The settings from `get`: the backend's, then `STORAGE_ENCRYPTION` and its key file.
    pub fn from_lookup(get: impl Fn(&str) -> Option<String>) -> anyhow::Result<Self> {
        let backend = StorageSettings::from_lookup(&get)?;
        let encryption = Encryption::from_lookup(
            |name| {
                get(name)
                    .map(|value| value.trim().to_string())
                    .filter(|value| !value.is_empty())
            },
            backend.kind(),
        )?;
        Ok(Self {
            backend,
            encryption,
        })
    }

    /// `backend`, without encryption.
    pub fn plain(backend: StorageSettings) -> Self {
        Self {
            backend,
            encryption: Encryption::Off,
        }
    }

    /// `backend`, encrypted with the key in `key_file`.
    pub fn encrypted(backend: StorageSettings, key_file: impl Into<std::path::PathBuf>) -> Self {
        Self {
            backend,
            encryption: Encryption::On {
                key_file: key_file.into(),
            },
        }
    }

    /// For logs and messages: "the B2 bucket `acme-files` in us-west-004, encrypted".
    pub fn describe(&self) -> String {
        match self.encryption {
            Encryption::On { .. } => format!("{}, encrypted", self.backend.describe()),
            Encryption::Off => self.backend.describe(),
        }
    }

    /// Two settings with the same place keep their chunks in the same place.
    pub fn place(&self) -> String {
        self.backend.place()
    }
}

/// What the store is opened for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Purpose {
    /// The service: waits up to 5 minutes for Otterflo Cloud's credentials, makes a missing key
    /// file for a store that holds nothing encrypted, runs the storage check.
    Serve,
    /// `otterflo-storage check`: checks with a throwaway key when the key file is missing.
    Check,
    /// `migrate`'s target: makes a missing key file like the service, runs the storage check.
    Target,
    /// `migrate`'s source, `rekey`, `key drop`: the key file must be there; no probe.
    Source,
}

impl Purpose {
    fn when_missing(self) -> WhenMissing {
        match self {
            Self::Serve | Self::Target => WhenMissing::Make,
            Self::Check => WhenMissing::Throwaway,
            Self::Source => WhenMissing::Refuse,
        }
    }

    fn timing(self) -> cloud::Timing {
        match self {
            Self::Serve => cloud::Timing::SERVE,
            _ => cloud::Timing::COMMAND,
        }
    }
}

/// A store, checked and ready.
pub struct Opened {
    /// What the service reads and writes through: the encryption layer when it is on.
    pub objects: Objects,
    /// The store underneath, which sees only what is stored (ciphertext when encrypted).
    pub raw: Objects,
    /// The encryption layer, when it is on (the same store as `objects`).
    pub encrypted: Option<Arc<EncryptedStore>>,
    /// Otterflo Cloud's credentials, for `otterflo-cloud`.
    pub cloud: Option<Arc<Credentials>>,
    /// Things to tell the person running a command.
    pub notes: Vec<String>,
}

impl Opened {
    pub fn key(&self) -> Option<Arc<StorageKey>> {
        self.encrypted.as_ref().map(|store| store.key())
    }
}

/// Opens `storage` for `purpose`: Otterflo Cloud's credentials first, then the key check, then
/// the storage check (`contracts/object-storage.md`, "The key check", "The storage check").
pub async fn open(storage: &Storage, purpose: Purpose) -> anyhow::Result<Opened> {
    open_with(storage, purpose, purpose.timing()).await
}

/// [`open`], with Otterflo Cloud's timing (tests use short ones).
pub async fn open_with(
    storage: &Storage,
    purpose: Purpose,
    timing: cloud::Timing,
) -> anyhow::Result<Opened> {
    let cloud = match &storage.backend {
        StorageSettings::Cloud(settings) => Some(Credentials::start(settings, timing).await?),
        _ => None,
    };
    let build = |tuning| match &cloud {
        Some(credentials) => credentials.store(tuning),
        None => backend::build(&storage.backend, tuning),
    };
    let check_raw = build(Tuning::Check)?;
    let mut notes = Vec::new();
    let checked = match &storage.encryption {
        Encryption::On { key_file } => {
            let checked = encryption::check_key(
                key_file,
                &storage.backend,
                &check_raw,
                purpose.when_missing(),
            )
            .await?;
            if checked.throwaway {
                notes.push(format!(
                    "STORAGE_ENCRYPTION_KEY_FILE ({}) doesn't exist yet: the service makes it on \
                     its first start (or run `otterflo-storage key create`). The check used a \
                     throwaway key.",
                    key_file.display()
                ));
            }
            if checked.made {
                notes.push(format!(
                    "Made a new storage key at {}. Back it up outside this server: \
                     `otterflo-storage key export`.",
                    key_file.display()
                ));
            }
            Some((checked.key, key_file.clone()))
        }
        Encryption::Off => None,
    };
    if purpose != Purpose::Source {
        let check: Objects = match &checked {
            Some((key, _)) => Arc::new(EncryptedStore::new(check_raw.clone(), key.clone())),
            None => check_raw.clone(),
        };
        probe::check(&check, &storage.backend).await?;
    }
    let raw = build(Tuning::Serve)?;
    let encrypted = checked
        .map(|(key, key_file)| Arc::new(EncryptedStore::with_key_file(raw.clone(), key, key_file)));
    let objects: Objects = match &encrypted {
        Some(store) => store.clone(),
        None => raw.clone(),
    };
    Ok(Opened {
        objects,
        raw,
        encrypted,
        cloud,
        notes,
    })
}

/// The database check (`contracts/object-storage.md`, "The key check"): a chunk the storage
/// schema records is where the settings say. If it isn't, and the store holds the other kind of
/// chunks (plain ones while encryption is on, or encrypted ones while it is off), the service
/// stops; otherwise it warns.
pub async fn check_database(
    pool: &PgPool,
    storage: &Storage,
    opened: &Opened,
) -> anyhow::Result<()> {
    let row: Option<(Uuid, Vec<u8>)> =
        sqlx::query_as("SELECT workspace_id, hash FROM storage.chunks LIMIT 1")
            .fetch_optional(pool)
            .await?;
    let Some((workspace, hash)) = row else {
        return Ok(());
    };
    let Some(hash) = otterflo_chunk::Hash::from_slice(&hash) else {
        return Ok(());
    };
    let path = chunk_path(workspace, &hash);
    let missing = |err: &object_store::Error| {
        matches!(
            err,
            object_store::Error::NotFound { .. } | object_store::Error::PermissionDenied { .. }
        )
    };
    match opened.objects.head(&path).await {
        Ok(_) => return Ok(()),
        Err(err) if missing(&err) => {}
        Err(err) => {
            tracing::warn!(error = %err, "could not look for a recorded chunk in object storage");
            return Ok(());
        }
    }
    let place = storage.backend.describe();
    if storage.encryption.is_on() {
        if opened.raw.head(&path).await.is_ok() {
            bail!(
                "{place} holds chunks stored without encryption, but STORAGE_ENCRYPTION is on \
                 (it is on by default with otterflo-cloud). Set STORAGE_ENCRYPTION=off for this \
                 store, or move the chunks to an encrypted store with `otterflo-storage migrate` \
                 (docs/self-hosting/storage.md)"
            );
        }
    } else if opened
        .raw
        .head(&encryption::key_check_path(1))
        .await
        .is_ok()
    {
        bail!(
            "{place} holds encrypted chunks, but STORAGE_ENCRYPTION is off: set \
             STORAGE_ENCRYPTION=on and STORAGE_ENCRYPTION_KEY_FILE to the key it was encrypted \
             with (docs/self-hosting/storage.md)"
        );
    }
    tracing::warn!(
        storage = %place,
        %workspace,
        %hash,
        "a chunk the database records isn't in object storage: is this the bucket the server used?"
    );
    Ok(())
}

/// How long [`check_database`] may take before the service starts anyway.
pub const DATABASE_CHECK_TIMEOUT: Duration = Duration::from_secs(30);
