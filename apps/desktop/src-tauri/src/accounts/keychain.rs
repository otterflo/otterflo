//! Session tokens in the Keychain, one item per account (contracts/desktop.md, "Signing in").
//!
//! - Service `com.otterflo.desktop.session`, account the Otterflo user id, data the bearer token
//!   (UTF-8). The drive extension reads the same item to mint storage tokens.
//! - In a signed build, the item goes in the data protection keychain, in the access group
//!   `<team>.com.otterflo.desktop`: the App Group the drive extension shares. An unsigned
//!   development build can't use it (`errSecMissingEntitlement`), so its items go in the login
//!   keychain, and the extension can't load anyway.
//!
//! Tokens never leave this module except as the `Authorization` header the web UI asks for.
//!
//! "Run my tasks on this Mac" keeps each Mac's runner token the same way, under its own service,
//! `com.otterflo.desktop.runner`, with `<userId>.<workspaceId>` as the account
//! ([`Keychain::for_runners`]).
//!
//! The person's own MCP servers on this computer keep their secret values under
//! `com.otterflo.desktop.local-mcp`, one item per server ([`Keychain::for_local_servers`]).

use std::collections::HashMap;
use std::sync::Mutex;

/// The Keychain service of every account's session token.
pub const SESSION_SERVICE: &str = "com.otterflo.desktop.session";
/// The Keychain service of each Mac's runner token (contracts/desktop.md, "Run my tasks on this Mac").
pub const RUNNER_SERVICE: &str = "com.otterflo.desktop.runner";

pub trait SecretStore: Send + Sync {
    fn get(&self, user_id: &str) -> anyhow::Result<Option<String>>;
    fn set(&self, user_id: &str, label: &str, token: &str) -> anyhow::Result<()>;
    fn delete(&self, user_id: &str) -> anyhow::Result<()>;
}

/// Tokens kept in memory: tests, and a Mac without a usable Keychain.
#[derive(Default)]
pub struct MemoryStore(Mutex<HashMap<String, String>>);

impl SecretStore for MemoryStore {
    fn get(&self, user_id: &str) -> anyhow::Result<Option<String>> {
        Ok(self.0.lock().unwrap().get(user_id).cloned())
    }
    fn set(&self, user_id: &str, _label: &str, token: &str) -> anyhow::Result<()> {
        self.0.lock().unwrap().insert(user_id.to_string(), token.to_string());
        Ok(())
    }
    fn delete(&self, user_id: &str) -> anyhow::Result<()> {
        self.0.lock().unwrap().remove(user_id);
        Ok(())
    }
}

#[cfg(target_os = "macos")]
pub use mac::Keychain;

#[cfg(target_os = "macos")]
mod mac {
    use security_framework::passwords::{
        PasswordOptions, delete_generic_password_options, generic_password, set_generic_password_options,
    };

    use super::{RUNNER_SERVICE, SESSION_SERVICE, SecretStore};

    /// `errSecItemNotFound`.
    const NOT_FOUND: i32 = -25300;
    /// `errSecMissingEntitlement`: an unsigned build has no access group.
    const MISSING_ENTITLEMENT: i32 = -34018;

    pub struct Keychain {
        /// The App Group the drive extension shares, or none for the login keychain.
        access_group: Option<String>,
        service: &'static str,
        description: &'static str,
    }

    impl Keychain {
        /// Accounts' session tokens.
        pub fn new(access_group: Option<String>) -> Self {
            Self { access_group, service: SESSION_SERVICE, description: "Otterflo sign-in" }
        }

        /// Each Mac's runner token, by `<userId>.<workspaceId>`.
        pub fn for_runners(access_group: Option<String>) -> Self {
            Self { access_group, service: RUNNER_SERVICE, description: "Otterflo: Run my tasks on this Mac" }
        }

        /// The secret values of the person's own MCP servers on this computer, by server id
        /// (src/local_servers): the login keychain, since the drive extension never reads them.
        pub fn for_local_servers() -> Self {
            Self { access_group: None, service: crate::local_servers::SECRET_SERVICE, description: "Otterflo: an MCP server on this computer" }
        }

        /// The data protection keychain in the access group, or the login keychain.
        fn options(&self, user_id: &str, shared: bool) -> PasswordOptions {
            let mut options = PasswordOptions::new_generic_password(self.service, user_id);
            if let (true, Some(group)) = (shared, &self.access_group) {
                options.use_protected_keychain();
                options.set_access_group(group);
            }
            options
        }

        /// Where to look: the shared group first, then (for a build that can't use it) the login keychain.
        fn places(&self) -> &'static [bool] {
            if self.access_group.is_some() { &[true, false] } else { &[false] }
        }
    }

    impl SecretStore for Keychain {
        fn get(&self, user_id: &str) -> anyhow::Result<Option<String>> {
            for &shared in self.places() {
                match generic_password(self.options(user_id, shared)) {
                    Ok(bytes) => return Ok(Some(String::from_utf8(bytes)?)),
                    Err(error) if error.code() == NOT_FOUND || error.code() == MISSING_ENTITLEMENT => continue,
                    Err(error) => anyhow::bail!("Keychain read failed ({})", error.code()),
                }
            }
            Ok(None)
        }

        fn set(&self, user_id: &str, label: &str, token: &str) -> anyhow::Result<()> {
            let mut last = 0;
            for &shared in self.places() {
                let mut options = self.options(user_id, shared);
                options.set_label(label);
                options.set_description(self.description);
                match set_generic_password_options(token.as_bytes(), options) {
                    Ok(()) => return Ok(()),
                    // Unsigned: the extension can't load anyway, so the login keychain will do.
                    Err(error) if error.code() == MISSING_ENTITLEMENT => last = error.code(),
                    Err(error) => anyhow::bail!("Keychain write failed ({})", error.code()),
                }
            }
            anyhow::bail!("Keychain write failed ({last})")
        }

        fn delete(&self, user_id: &str) -> anyhow::Result<()> {
            for &shared in self.places() {
                match delete_generic_password_options(self.options(user_id, shared)) {
                    Ok(()) => {}
                    Err(error) if error.code() == NOT_FOUND || error.code() == MISSING_ENTITLEMENT => {}
                    Err(error) => anyhow::bail!("Keychain delete failed ({})", error.code()),
                }
            }
            Ok(())
        }
    }
}
