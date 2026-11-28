//! Where a server runner's sandboxes run: Docker (the default, for development and
//! self-hosting) or E2B (the hosted cloud), picked by `SANDBOX_PROVIDER` (contracts/agent-runs.md,
//! "E2B sandboxes"). Both give the runner the same sandbox interface, plus what its loops need:
//! whether the provider answers, whether an agent's image (or template) is there, and the sweeps.

use crate::config::Config;
use crate::docker::DockerProvider;
use crate::e2b::E2bProvider;
use crate::records::Sandboxes;
use crate::sandbox::{SandboxError, SandboxProvider};
use async_trait::async_trait;
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

#[async_trait]
pub trait Backend: SandboxProvider + Sandboxes {
    /// For logs: `Docker` or `E2B`.
    fn name(&self) -> &'static str;
    /// Where it talks to the provider, for messages.
    fn address(&self) -> String;
    async fn ping(&self) -> bool;
    /// Whether an agent's image (Docker) or template (E2B) is there.
    async fn has_image(&self, image: &str) -> Result<bool, SandboxError>;
    /// Removes kept sandboxes whose time is up. E2B removes its own.
    async fn remove_expired_kept(
        &self,
        labels: &BTreeMap<String, String>,
    ) -> Result<usize, SandboxError>;
    /// Its sandboxes install some agents as they start instead of holding them: Claude Code on
    /// E2B, whose template doesn't hold it (`agent_install.rs`). Docker's images hold every agent.
    fn installs_agents_at_start(&self) -> bool {
        false
    }
}

#[async_trait]
impl Backend for DockerProvider {
    fn name(&self) -> &'static str {
        "Docker"
    }

    fn address(&self) -> String {
        self.engine.address()
    }

    async fn ping(&self) -> bool {
        self.engine.ping().await
    }

    async fn has_image(&self, image: &str) -> Result<bool, SandboxError> {
        DockerProvider::has_image(self, image).await
    }

    async fn remove_expired_kept(
        &self,
        labels: &BTreeMap<String, String>,
    ) -> Result<usize, SandboxError> {
        DockerProvider::remove_expired_kept(self, labels).await
    }
}

#[async_trait]
impl Backend for E2bProvider {
    fn name(&self) -> &'static str {
        "E2B"
    }

    fn installs_agents_at_start(&self) -> bool {
        true
    }

    fn address(&self) -> String {
        E2bProvider::address(self)
    }

    async fn ping(&self) -> bool {
        E2bProvider::ping(self).await
    }

    async fn has_image(&self, image: &str) -> Result<bool, SandboxError> {
        self.has_template(image).await
    }

    /// A kept E2B sandbox times out, pauses, and goes after its retention (an hour).
    async fn remove_expired_kept(
        &self,
        _labels: &BTreeMap<String, String>,
    ) -> Result<usize, SandboxError> {
        Ok(0)
    }
}

/// The provider for a server runner's sandboxes, or None when it can't be used.
pub fn sandbox_backend(config: &Config) -> Option<Arc<dyn Backend>> {
    match &config.e2b {
        Some(settings) => match E2bProvider::new(settings.clone()) {
            Ok(provider) => Some(Arc::new(provider)),
            Err(error) => {
                tracing::warn!("Coding agents: can't use E2B ({error}). They stay off.");
                None
            }
        },
        None => crate::runner::docker_provider(config).map(|p| p as Arc<dyn Backend>),
    }
}

/// Each agent's image by harness id, or its E2B template with `SANDBOX_PROVIDER=e2b`, before
/// `SANDBOX_IMAGES`.
pub fn agent_images(config: &Config) -> HashMap<String, String> {
    match config.e2b {
        Some(_) => crate::e2b::default_templates(),
        None => crate::runner::default_images(),
    }
}
