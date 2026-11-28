//! What a view operation can fail with, as the errno the kernel passes on
//! (`contracts/workspace-view.md`, "Errors").

use otterflo_sync::SyncError;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ViewError {
    /// Not in the view, or not any more.
    #[error("not in the view")]
    NotFound,
    /// The token doesn't allow it (no `read` or `write` on the share root, or revoked), or it
    /// can't be changed (a virtual file, a repo folder's mount point).
    #[error("{0}")]
    Denied(String),
    #[error("the name is in use")]
    Exists,
    #[error("not a folder")]
    NotDir,
    #[error("a folder")]
    IsDir,
    #[error("the folder isn't empty")]
    NotEmpty,
    /// A rename the view can't make in place (a folder from storage, in or out of a repo
    /// folder): tools copy and delete instead.
    #[error("{0}")]
    CrossDevice(String),
    #[error("{0}")]
    Invalid(String),
    /// The draft is full.
    #[error("the draft is full")]
    NoSpace,
    /// Past 16 GiB a file.
    #[error("files are at most 16 GiB")]
    TooLarge,
    #[error("not supported")]
    Unsupported,
    /// Storage or the token callback can't be reached, or the local disk failed.
    #[error("{0}")]
    Io(String),
    /// A local file system's own error (repo folders, the draft), errno as it was.
    #[error("{message}")]
    Os { errno: i32, message: String },
}

pub type Result<T, E = ViewError> = std::result::Result<T, E>;

impl ViewError {
    /// The errno for the kernel.
    pub fn errno(&self) -> i32 {
        match self {
            Self::NotFound => libc::ENOENT,
            Self::Denied(_) => libc::EACCES,
            Self::Exists => libc::EEXIST,
            Self::NotDir => libc::ENOTDIR,
            Self::IsDir => libc::EISDIR,
            Self::NotEmpty => libc::ENOTEMPTY,
            Self::CrossDevice(_) => libc::EXDEV,
            Self::Invalid(_) => libc::EINVAL,
            Self::NoSpace => libc::ENOSPC,
            Self::TooLarge => libc::EFBIG,
            Self::Unsupported => libc::EOPNOTSUPP,
            Self::Io(_) => libc::EIO,
            Self::Os { errno, .. } => *errno,
        }
    }

    pub(crate) fn denied(message: impl Into<String>) -> Self {
        Self::Denied(message.into())
    }

    pub(crate) fn io(message: impl Into<String>) -> Self {
        Self::Io(message.into())
    }
}

impl From<SyncError> for ViewError {
    fn from(err: SyncError) -> Self {
        match err {
            SyncError::NotFound { .. } => Self::NotFound,
            SyncError::NotSignedIn { message }
            | SyncError::NotPermitted { message }
            | SyncError::DeletionRejected { message } => Self::Denied(message),
            SyncError::NameTaken { .. } => Self::Exists,
            SyncError::TooLarge { .. } => Self::TooLarge,
            SyncError::Invalid { message } => Self::Invalid(message),
            SyncError::NeverSynced { name } => Self::Invalid(format!("{name} can't be saved")),
            other => Self::Io(other.to_string()),
        }
    }
}

impl From<std::io::Error> for ViewError {
    fn from(err: std::io::Error) -> Self {
        Self::Os {
            errno: err.raw_os_error().unwrap_or(libc::EIO),
            message: err.to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn engine_errors_map_to_errnos() {
        let errno = |err: SyncError| ViewError::from(err).errno();
        assert_eq!(
            errno(SyncError::NotFound {
                message: "x".into()
            }),
            libc::ENOENT
        );
        assert_eq!(
            errno(SyncError::NotSignedIn {
                message: "x".into()
            }),
            libc::EACCES
        );
        assert_eq!(
            errno(SyncError::NotPermitted {
                message: "x".into()
            }),
            libc::EACCES
        );
        assert_eq!(
            errno(SyncError::Offline {
                message: "x".into()
            }),
            libc::EIO
        );
        assert_eq!(
            errno(SyncError::TooLarge {
                message: "x".into()
            }),
            libc::EFBIG
        );
        let os = ViewError::from(std::io::Error::from_raw_os_error(libc::ENOTEMPTY));
        assert_eq!(os.errno(), libc::ENOTEMPTY);
    }
}
