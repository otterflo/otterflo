//! The signed-in accounts, without their tokens (those are in the Keychain): who they are, their
//! workspaces as `GET /v1/me` last listed them, and which one is active. Kept in
//! `accounts-<api host>.json` in the app's data folder, so a development build and a production
//! build each keep their own.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub slug: String,
    pub role: String,
    #[serde(default)]
    pub logo: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub user_id: String,
    pub name: String,
    pub email: String,
    #[serde(default)]
    pub image: Option<String>,
    /// When the session ends unless it refreshes (`expiresAt` from `/v1/desktop/token`).
    #[serde(default)]
    pub expires_at: Option<String>,
    #[serde(default)]
    pub workspaces: Vec<Workspace>,
    /// The API turned the token down (`401`): the person signs in again.
    #[serde(default)]
    pub needs_sign_in: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountList {
    /// In the order they were added: the account menu lists them so (D11).
    pub accounts: Vec<Account>,
    /// The account the windows act as.
    pub active: Option<String>,
}

impl AccountList {
    pub fn get(&self, user_id: &str) -> Option<&Account> {
        self.accounts.iter().find(|account| account.user_id == user_id)
    }

    pub fn get_mut(&mut self, user_id: &str) -> Option<&mut Account> {
        self.accounts.iter_mut().find(|account| account.user_id == user_id)
    }

    /// The active account; the first one when the choice was lost.
    pub fn active(&self) -> Option<&Account> {
        self.active
            .as_deref()
            .and_then(|id| self.get(id))
            .or_else(|| self.accounts.first())
    }

    /// Adds a newly signed-in account, or refreshes one signed in again, keeping its place.
    /// Either way it becomes the active one: the person just chose it in the browser.
    pub fn upsert(&mut self, account: Account) {
        let id = account.user_id.clone();
        match self.get_mut(&id) {
            Some(existing) => *existing = account,
            None => self.accounts.push(account),
        }
        self.active = Some(id);
    }

    /// Makes another signed-in account the active one. False when there is no such account.
    pub fn switch(&mut self, user_id: &str) -> bool {
        if self.get(user_id).is_none() {
            return false;
        }
        self.active = Some(user_id.to_string());
        true
    }

    /// Forgets an account. The active one falls to the first account left, if any.
    pub fn remove(&mut self, user_id: &str) -> Option<Account> {
        let index = self.accounts.iter().position(|account| account.user_id == user_id)?;
        let removed = self.accounts.remove(index);
        if self.active.as_deref() == Some(user_id) {
            self.active = self.accounts.first().map(|account| account.user_id.clone());
        }
        Some(removed)
    }

    /// The account a workspace belongs to: `user_id` when given, else the active account when it
    /// is a member, else the first account that is.
    pub fn owner_of(&self, workspace_id: &str, user_id: Option<&str>) -> Option<&Account> {
        let member = |account: &&Account| account.workspaces.iter().any(|ws| ws.id == workspace_id);
        if let Some(id) = user_id {
            return self.get(id).filter(member);
        }
        self.active().filter(member).or_else(|| self.accounts.iter().find(member))
    }
}

/// `accounts-<host>[-<port>].json`, for the API at `api_url`.
pub fn file_for(data_dir: &Path, api_url: &url::Url) -> PathBuf {
    let host = api_url.host_str().unwrap_or("otterflo");
    let name = match api_url.port() {
        Some(port) => format!("accounts-{host}-{port}.json"),
        None => format!("accounts-{host}.json"),
    };
    data_dir.join(name)
}

pub fn load(path: &Path) -> AccountList {
    std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

pub fn save(path: &Path, list: &AccountList) -> anyhow::Result<()> {
    crate::files::write_private(path, &serde_json::to_vec_pretty(list)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn account(id: &str, workspaces: &[&str]) -> Account {
        Account {
            user_id: id.into(),
            name: "Alex Morgan".into(),
            email: format!("{id}@fernway.example"),
            image: None,
            expires_at: None,
            workspaces: workspaces
                .iter()
                .map(|ws| Workspace {
                    id: ws.to_string(),
                    name: ws.to_string(),
                    slug: ws.to_string(),
                    role: "owner".into(),
                    logo: None,
                    color: None,
                })
                .collect(),
            needs_sign_in: false,
        }
    }

    #[test]
    fn a_new_account_becomes_active_and_keeps_its_place_when_signed_in_again() {
        let mut list = AccountList::default();
        list.upsert(account("u1", &["fernway"]));
        list.upsert(account("u2", &["kestrel"]));
        assert_eq!(list.active().unwrap().user_id, "u2");
        list.upsert(account("u1", &["fernway", "sandbox"]));
        assert_eq!(list.accounts.iter().map(|a| a.user_id.as_str()).collect::<Vec<_>>(), ["u1", "u2"]);
        assert_eq!(list.active().unwrap().user_id, "u1");
        assert_eq!(list.get("u1").unwrap().workspaces.len(), 2);
    }

    #[test]
    fn switching_needs_a_signed_in_account() {
        let mut list = AccountList::default();
        list.upsert(account("u1", &[]));
        list.upsert(account("u2", &[]));
        assert!(list.switch("u1"));
        assert_eq!(list.active().unwrap().user_id, "u1");
        assert!(!list.switch("nobody"));
        assert_eq!(list.active().unwrap().user_id, "u1");
    }

    #[test]
    fn removing_the_active_account_falls_back_to_the_first() {
        let mut list = AccountList::default();
        list.upsert(account("u1", &[]));
        list.upsert(account("u2", &[]));
        list.upsert(account("u3", &[]));
        assert!(list.switch("u2"));
        list.remove("u2");
        assert_eq!(list.active().unwrap().user_id, "u1");
        list.remove("u1");
        list.remove("u3");
        assert!(list.active().is_none());
        assert!(list.remove("u3").is_none());
    }

    #[test]
    fn a_lost_choice_reads_as_the_first_account() {
        let mut list = AccountList::default();
        list.upsert(account("u1", &[]));
        list.active = Some("gone".into());
        assert_eq!(list.active().unwrap().user_id, "u1");
    }

    #[test]
    fn a_workspace_belongs_to_the_named_account_then_the_active_one() {
        let mut list = AccountList::default();
        list.upsert(account("u1", &["fernway", "shared"]));
        list.upsert(account("u2", &["kestrel", "shared"]));
        assert_eq!(list.owner_of("shared", None).unwrap().user_id, "u2");
        assert_eq!(list.owner_of("shared", Some("u1")).unwrap().user_id, "u1");
        assert_eq!(list.owner_of("fernway", None).unwrap().user_id, "u1");
        assert!(list.owner_of("kestrel", Some("u1")).is_none());
        assert!(list.owner_of("nowhere", None).is_none());
    }

    #[test]
    fn each_api_keeps_its_own_file() {
        let dir = Path::new("/data");
        let dev = url::Url::parse("http://api.otterflo.localhost:4300").unwrap();
        let prod = url::Url::parse("https://api.otterflo.com").unwrap();
        assert_eq!(file_for(dir, &dev), Path::new("/data/accounts-api.otterflo.localhost-4300.json"));
        assert_eq!(file_for(dir, &prod), Path::new("/data/accounts-api.otterflo.com.json"));
    }

    #[test]
    fn saves_and_loads() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("accounts.json");
        let mut list = AccountList::default();
        list.upsert(account("u1", &["fernway"]));
        save(&path, &list).unwrap();
        assert_eq!(load(&path), list);
        assert_eq!(load(&dir.path().join("missing.json")), AccountList::default());
    }
}
