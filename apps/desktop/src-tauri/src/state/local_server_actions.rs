//! The person's own MCP servers on this computer on the bridge (src/local_servers): "On this
//! computer" on the Plugins page and its form. Each is kept by account and workspace; the
//! account is the one that has the workspace (`userId` when two do).

use serde_json::Value;

use super::{AppState, BridgeError, BridgeResult, Change};
use crate::local_servers::probe::ProbeResult;
use crate::local_servers::{AddError, Invalid, LocalServersView, ServerInput, ServerView};

fn add_error(error: AddError) -> BridgeError {
    match error {
        AddError::Invalid(invalid) => invalid_error(invalid),
        AddError::NotFound => BridgeError::new("not_found", "That server isn't on this computer any more."),
        AddError::Failed(error) => BridgeError::new("failed", error.to_string()),
    }
}

fn invalid_error(invalid: Invalid) -> BridgeError {
    BridgeError::invalid_field(invalid.field, invalid.message)
}

/// The form's input: `{ name, command, args, env: [{ name, value, secret }], enabled? }`.
pub fn server_input(value: &Value) -> BridgeResult<ServerInput> {
    serde_json::from_value(value.clone()).map_err(|_| BridgeError::new("invalid", "The server's details are missing or the wrong type."))
}

impl AppState {
    fn local_owner(&self, workspace_id: &str, user_id: Option<&str>) -> BridgeResult<String> {
        let accounts = self.accounts.lock().unwrap();
        let account = accounts.owner_of(workspace_id, user_id).ok_or_else(|| BridgeError::new("not_found", "No signed-in account has that workspace."))?;
        Ok(account.user_id.clone())
    }

    pub async fn local_servers(&self, workspace_id: &str, user_id: Option<&str>) -> BridgeResult<LocalServersView> {
        let owner = self.local_owner(workspace_id, user_id)?;
        Ok(self.folders.shared().agent_files.local_view(&owner, workspace_id).await)
    }

    pub async fn add_local_server(&self, workspace_id: &str, input: &ServerInput, user_id: Option<&str>) -> BridgeResult<ServerView> {
        let owner = self.local_owner(workspace_id, user_id)?;
        let view = self.folders.shared().agent_files.add_local(&owner, workspace_id, input).await.map_err(add_error)?;
        self.notify(Change::Agents);
        Ok(view)
    }

    pub async fn update_local_server(&self, workspace_id: &str, server_id: &str, input: &ServerInput, user_id: Option<&str>) -> BridgeResult<ServerView> {
        let owner = self.local_owner(workspace_id, user_id)?;
        let view = self.folders.shared().agent_files.update_local(&owner, workspace_id, server_id, input).await.map_err(add_error)?;
        self.notify(Change::Agents);
        Ok(view)
    }

    pub async fn set_local_server_enabled(&self, workspace_id: &str, server_id: &str, enabled: bool, user_id: Option<&str>) -> BridgeResult<ServerView> {
        let owner = self.local_owner(workspace_id, user_id)?;
        let view = self.folders.shared().agent_files.set_local_enabled(&owner, workspace_id, server_id, enabled).await.map_err(add_error)?;
        self.notify(Change::Agents);
        Ok(view)
    }

    pub async fn remove_local_server(&self, workspace_id: &str, server_id: &str, user_id: Option<&str>) -> BridgeResult<()> {
        let owner = self.local_owner(workspace_id, user_id)?;
        if !self.folders.shared().agent_files.remove_local(&owner, workspace_id, server_id).await? {
            return Err(BridgeError::new("not_found", "That server isn't on this computer any more."));
        }
        self.notify(Change::Agents);
        Ok(())
    }

    /// Test: the form's input, or a saved server's (`serverId`, whose secrets fill the values left out).
    pub async fn test_local_server(&self, workspace_id: &str, input: &ServerInput, server_id: Option<&str>, user_id: Option<&str>) -> BridgeResult<ProbeResult> {
        let owner = self.local_owner(workspace_id, user_id)?;
        self.folders.shared().agent_files.test_local(&owner, workspace_id, input, server_id).await.map_err(invalid_error)
    }
}
