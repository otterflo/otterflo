//! What can go wrong, in the terms File Provider uses. Each variant maps to one
//! `NSFileProviderError` code on the Swift side (see the README, "Errors").

/// An error from the engine.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum SyncError {
    /// No storage token: the account is signed out, or its session ended.
    #[error("{message}")]
    NotSignedIn { message: String },
    /// The storage service can't be reached, or asked to try again later.
    #[error("{message}")]
    Offline { message: String },
    /// The item isn't there (deleted, or never was).
    #[error("{message}")]
    NotFound { message: String },
    /// The token doesn't allow this, or it can't be done from a drive (team folders are made,
    /// renamed and removed in Otterflo).
    #[error("{message}")]
    NotPermitted { message: String },
    /// Another item in the folder already has this name.
    #[error("{message}")]
    NameTaken { message: String },
    /// The name is on the "Never synced" list: it stays on this Mac.
    #[error("{name} stays on this device and never syncs")]
    NeverSynced { name: String },
    /// The item changed in Otterflo since the version the delete was based on, so it was kept.
    #[error("{message}")]
    DeletionRejected { message: String },
    /// The anchor is unknown or too new for the server: enumerate everything again.
    #[error("the sync anchor expired: enumerate again")]
    AnchorExpired,
    /// A progress listener asked to stop.
    #[error("cancelled")]
    Cancelled,
    /// Over a storage limit (16 GiB a file).
    #[error("{message}")]
    TooLarge { message: String },
    /// A request the engine or the server refused as malformed.
    #[error("{message}")]
    Invalid { message: String },
    /// Any other answer from the storage service.
    #[error("storage answered {status} {code}: {message}")]
    Server {
        status: u16,
        code: String,
        message: String,
    },
    /// The local disk or the state database.
    #[error("{message}")]
    Local { message: String },
}

impl SyncError {
    pub(crate) fn local(message: impl Into<String>) -> Self {
        Self::Local {
            message: message.into(),
        }
    }

    pub(crate) fn invalid(message: impl Into<String>) -> Self {
        Self::Invalid {
            message: message.into(),
        }
    }

    pub(crate) fn not_found(message: impl Into<String>) -> Self {
        Self::NotFound {
            message: message.into(),
        }
    }

    pub(crate) fn not_permitted(message: impl Into<String>) -> Self {
        Self::NotPermitted {
            message: message.into(),
        }
    }

    pub(crate) fn offline(message: impl Into<String>) -> Self {
        Self::Offline {
            message: message.into(),
        }
    }

    /// Whether this is a network problem, so a cached answer may stand in.
    pub fn is_offline(&self) -> bool {
        matches!(self, Self::Offline { .. })
    }
}

impl From<rusqlite::Error> for SyncError {
    fn from(err: rusqlite::Error) -> Self {
        Self::local(format!("sync state: {err}"))
    }
}

impl From<std::io::Error> for SyncError {
    fn from(err: std::io::Error) -> Self {
        Self::local(err.to_string())
    }
}

impl From<tokio::task::JoinError> for SyncError {
    fn from(err: tokio::task::JoinError) -> Self {
        if err.is_cancelled() {
            Self::Cancelled
        } else {
            Self::local(format!("engine task failed: {err}"))
        }
    }
}

pub type Result<T, E = SyncError> = std::result::Result<T, E>;
