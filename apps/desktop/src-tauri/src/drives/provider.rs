//! The system's side of the drives: `NSFileProviderManager`, through the objc2 bindings.
//!
//! Every call waits for macOS's completion handler, at most `TIMEOUT`, so call these off the main
//! thread (`FileProviderDrives` runs them with `spawn_blocking`). `Provider` lets the tests stand
//! in for macOS.

use std::path::{Path, PathBuf};
use std::time::Duration;

/// How long macOS gets to answer one call.
pub const TIMEOUT: Duration = Duration::from_secs(60);

/// A File Provider domain registered by this app.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DomainInfo {
    /// `<userId>.<workspaceId>`.
    pub id: String,
    pub display_name: String,
    /// False when the person turned the drive off in System Settings, or hasn't turned it on yet.
    pub user_enabled: bool,
}

/// What removing a domain does with files on this Mac.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RemoveMode {
    /// Everything goes.
    RemoveAll,
    /// Changes not uploaded yet are kept in a folder macOS picks; the rest goes.
    PreserveUnsynced,
}

#[derive(Debug, thiserror::Error)]
pub enum ProviderError {
    /// From macOS, with its domain and code: `NSFileProviderErrorDomain -2001: …`.
    #[error("{domain} {code}: {message}")]
    System { domain: String, code: isize, message: String },
    #[error("macOS didn't answer within {0:?}")]
    Timeout(Duration),
    #[error("no drive {0} on this Mac")]
    NoDomain(String),
    #[error("{0} isn't in an Otterflo drive")]
    NotInDrive(PathBuf),
    #[error("drives need macOS")]
    Unsupported,
}

/// `NSFileProviderRootContainerItemIdentifier`: the whole drive, as `pins.json` names it.
pub const ROOT_ITEM: &str = "NSFileProviderRootContainerItemIdentifier";

pub trait Provider: Send + Sync {
    fn domains(&self) -> Result<Vec<DomainInfo>, ProviderError>;
    /// Adds a domain, or renames one already there (macOS updates its display name).
    fn add(&self, id: &str, display_name: &str) -> Result<(), ProviderError>;
    /// Returns where macOS kept unsynced changes, if it kept any.
    fn remove(&self, id: &str, mode: RemoveMode) -> Result<Option<PathBuf>, ProviderError>;
    /// The folder macOS made for an item (`~/Library/CloudStorage/…`); `ROOT_ITEM` for the drive.
    fn user_visible_path(&self, id: &str, item: &str) -> Result<PathBuf, ProviderError>;
    /// The item and domain of a file in a drive's folder.
    fn identify(&self, path: &Path) -> Result<(String, String), ProviderError>;
    /// Asks the extension for changes now: it reads `pins.json` again.
    fn signal_working_set(&self, id: &str) -> Result<(), ProviderError>;
    /// Pauses syncing (Finder shows `reason`), or resumes it with `None`.
    fn set_paused(&self, id: &str, reason: Option<&str>) -> Result<(), ProviderError>;
}

#[cfg(target_os = "macos")]
pub use mac::SystemProvider;

#[cfg(target_os = "macos")]
mod mac {
    use std::path::{Path, PathBuf};
    use std::ptr::NonNull;
    use std::sync::mpsc;

    use block2::RcBlock;
    use objc2::AllocAnyThread;
    use objc2::rc::Retained;
    use objc2_file_provider::{
        NSFileProviderDomain, NSFileProviderDomainRemovalMode, NSFileProviderManager, NSFileProviderManagerDisconnectionOptions,
        NSFileProviderRootContainerItemIdentifier, NSFileProviderWorkingSetContainerItemIdentifier,
    };
    use objc2_foundation::{NSArray, NSError, NSString, NSURL};

    use super::{DomainInfo, Provider, ProviderError, ROOT_ITEM, RemoveMode, TIMEOUT};

    /// The real `NSFileProviderManager`. Only works in the app bundle that embeds the extension.
    #[derive(Default)]
    pub struct SystemProvider;

    fn error_of(error: *mut NSError) -> Option<ProviderError> {
        // SAFETY: macOS passes either null or a valid NSError that lives for the callback.
        let error = unsafe { error.as_ref() }?;
        Some(ProviderError::System {
            domain: error.domain().to_string(),
            code: error.code(),
            message: error.localizedDescription().to_string(),
        })
    }

    fn path_of(url: *mut NSURL) -> Option<PathBuf> {
        // SAFETY: as above, null or a valid NSURL.
        let url = unsafe { url.as_ref() }?;
        url.path().map(|path| PathBuf::from(path.to_string()))
    }

    fn wait<T>(receiver: mpsc::Receiver<T>) -> Result<T, ProviderError> {
        receiver.recv_timeout(TIMEOUT).map_err(|_| ProviderError::Timeout(TIMEOUT))
    }

    fn done(receiver: mpsc::Receiver<Option<ProviderError>>) -> Result<(), ProviderError> {
        wait(receiver)?.map_or(Ok(()), Err)
    }

    /// A block that sends what macOS reports, once.
    fn error_block(sender: mpsc::Sender<Option<ProviderError>>) -> RcBlock<dyn Fn(*mut NSError)> {
        RcBlock::new(move |error: *mut NSError| {
            let _ = sender.send(error_of(error));
        })
    }

    fn new_domain(id: &str, display_name: &str) -> Retained<NSFileProviderDomain> {
        // SAFETY: a plain initializer with two valid strings.
        unsafe {
            NSFileProviderDomain::initWithIdentifier_displayName(
                NSFileProviderDomain::alloc(),
                &NSString::from_str(id),
                &NSString::from_str(display_name),
            )
        }
    }

    impl SystemProvider {
        fn registered(&self, id: &str) -> Result<Retained<NSFileProviderDomain>, ProviderError> {
            let (sender, receiver) = mpsc::channel();
            let block = RcBlock::new(move |domains: NonNull<NSArray<NSFileProviderDomain>>, error: *mut NSError| {
                if let Some(error) = error_of(error) {
                    let _ = sender.send(Err(error));
                    return;
                }
                // SAFETY: macOS passes a valid array for the callback's duration.
                let domains = unsafe { domains.as_ref() };
                let _ = sender.send(Ok(domains.iter().collect::<Vec<_>>()));
            });
            // SAFETY: the block lives until macOS calls it; the receiver waits for that.
            unsafe { NSFileProviderManager::getDomainsWithCompletionHandler(&block) };
            wait(receiver)??
                .into_iter()
                // SAFETY: reading a property.
                .find(|domain| unsafe { domain.identifier() }.to_string() == id)
                .ok_or_else(|| ProviderError::NoDomain(id.to_string()))
        }

        fn manager(&self, id: &str) -> Result<Retained<NSFileProviderManager>, ProviderError> {
            let domain = self.registered(id)?;
            // SAFETY: a registered domain.
            unsafe { NSFileProviderManager::managerForDomain(&domain) }.ok_or_else(|| ProviderError::NoDomain(id.to_string()))
        }
    }

    impl Provider for SystemProvider {
        fn domains(&self) -> Result<Vec<DomainInfo>, ProviderError> {
            let (sender, receiver) = mpsc::channel();
            let block = RcBlock::new(move |domains: NonNull<NSArray<NSFileProviderDomain>>, error: *mut NSError| {
                if let Some(error) = error_of(error) {
                    let _ = sender.send(Err(error));
                    return;
                }
                // SAFETY: macOS passes a valid array for the callback's duration.
                let domains = unsafe { domains.as_ref() };
                let list = domains
                    .iter()
                    .map(|domain| unsafe {
                        // SAFETY: reading properties of a valid domain.
                        DomainInfo {
                            id: domain.identifier().to_string(),
                            display_name: domain.displayName().to_string(),
                            user_enabled: domain.userEnabled(),
                        }
                    })
                    .collect::<Vec<_>>();
                let _ = sender.send(Ok(list));
            });
            // SAFETY: as in `registered`.
            unsafe { NSFileProviderManager::getDomainsWithCompletionHandler(&block) };
            wait(receiver)?
        }

        fn add(&self, id: &str, display_name: &str) -> Result<(), ProviderError> {
            let domain = new_domain(id, display_name);
            let (sender, receiver) = mpsc::channel();
            let block = error_block(sender);
            // SAFETY: valid domain; the block outlives the call.
            unsafe { NSFileProviderManager::addDomain_completionHandler(&domain, &block) };
            done(receiver)
        }

        fn remove(&self, id: &str, mode: RemoveMode) -> Result<Option<PathBuf>, ProviderError> {
            let domain = match self.registered(id) {
                Ok(domain) => domain,
                Err(ProviderError::NoDomain(_)) => return Ok(None),
                Err(error) => return Err(error),
            };
            let mode = match mode {
                RemoveMode::RemoveAll => NSFileProviderDomainRemovalMode::RemoveAll,
                RemoveMode::PreserveUnsynced => NSFileProviderDomainRemovalMode::PreserveDirtyUserData,
            };
            let (sender, receiver) = mpsc::channel();
            let block = RcBlock::new(move |url: *mut NSURL, error: *mut NSError| {
                let _ = sender.send(match error_of(error) {
                    Some(error) => Err(error),
                    None => Ok(path_of(url)),
                });
            });
            // SAFETY: a registered domain; the block outlives the call.
            unsafe { NSFileProviderManager::removeDomain_mode_completionHandler(&domain, mode, &block) };
            wait(receiver)?
        }

        fn user_visible_path(&self, id: &str, item: &str) -> Result<PathBuf, ProviderError> {
            let manager = self.manager(id)?;
            let (sender, receiver) = mpsc::channel();
            let block = RcBlock::new(move |url: *mut NSURL, error: *mut NSError| {
                let _ = sender.send(match error_of(error) {
                    Some(error) => Err(error),
                    None => path_of(url).ok_or_else(|| ProviderError::NoDomain(String::new())),
                });
            });
            let item = NSString::from_str(item);
            // SAFETY: the root constant is a static NSString; `item` lives through the call.
            let identifier: &NSString =
                if item.to_string() == ROOT_ITEM { unsafe { NSFileProviderRootContainerItemIdentifier } } else { &item };
            unsafe { manager.getUserVisibleURLForItemIdentifier_completionHandler(identifier, &block) };
            wait(receiver)?
        }

        fn identify(&self, path: &Path) -> Result<(String, String), ProviderError> {
            let url = NSURL::from_file_path(path).ok_or_else(|| ProviderError::NotInDrive(path.to_path_buf()))?;
            let (sender, receiver) = mpsc::channel();
            let block = RcBlock::new(move |item: *mut NSString, domain: *mut NSString, error: *mut NSError| {
                let _ = sender.send(match error_of(error) {
                    Some(error) => Err(error),
                    // SAFETY: null or valid strings for the callback's duration.
                    None => match unsafe { (item.as_ref(), domain.as_ref()) } {
                        (Some(item), Some(domain)) => Ok((item.to_string(), domain.to_string())),
                        _ => Err(ProviderError::NoDomain(String::new())),
                    },
                });
            });
            // SAFETY: a valid file URL; the block outlives the call.
            unsafe { NSFileProviderManager::getIdentifierForUserVisibleFileAtURL_completionHandler(&url, &block) };
            wait(receiver)?.map_err(|_| ProviderError::NotInDrive(path.to_path_buf()))
        }

        fn signal_working_set(&self, id: &str) -> Result<(), ProviderError> {
            let manager = self.manager(id)?;
            let (sender, receiver) = mpsc::channel();
            let block = error_block(sender);
            // SAFETY: the working set constant is a static NSString.
            unsafe {
                manager
                    .signalEnumeratorForContainerItemIdentifier_completionHandler(NSFileProviderWorkingSetContainerItemIdentifier, &block)
            };
            done(receiver)
        }

        fn set_paused(&self, id: &str, reason: Option<&str>) -> Result<(), ProviderError> {
            let manager = self.manager(id)?;
            let (sender, receiver) = mpsc::channel();
            let block = error_block(sender);
            match reason {
                // SAFETY: valid strings; the block outlives the call.
                Some(reason) => unsafe {
                    manager.disconnectWithReason_options_completionHandler(
                        &NSString::from_str(reason),
                        NSFileProviderManagerDisconnectionOptions(0),
                        &block,
                    )
                },
                None => unsafe { manager.reconnectWithCompletionHandler(&block) },
            }
            done(receiver)
        }
    }
}

/// Outside macOS there are no drives; every call says so.
#[cfg(not(target_os = "macos"))]
#[derive(Default)]
pub struct SystemProvider;

#[cfg(not(target_os = "macos"))]
impl Provider for SystemProvider {
    fn domains(&self) -> Result<Vec<DomainInfo>, ProviderError> {
        Ok(Vec::new())
    }
    fn add(&self, _: &str, _: &str) -> Result<(), ProviderError> {
        Err(ProviderError::Unsupported)
    }
    fn remove(&self, _: &str, _: RemoveMode) -> Result<Option<PathBuf>, ProviderError> {
        Err(ProviderError::Unsupported)
    }
    fn user_visible_path(&self, _: &str, _: &str) -> Result<PathBuf, ProviderError> {
        Err(ProviderError::Unsupported)
    }
    fn identify(&self, path: &Path) -> Result<(String, String), ProviderError> {
        Err(ProviderError::NotInDrive(path.to_path_buf()))
    }
    fn signal_working_set(&self, _: &str) -> Result<(), ProviderError> {
        Err(ProviderError::Unsupported)
    }
    fn set_paused(&self, _: &str, _: Option<&str>) -> Result<(), ProviderError> {
        Err(ProviderError::Unsupported)
    }
}
