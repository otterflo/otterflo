//! A person's cloud machine's network (contracts/agent-runs.md, "A person's cloud machine",
//! "Network"): on `internal` it reaches the runner's public hosts, as every `internal` E2B
//! sandbox, and Anthropic's three hosts, by name, pinned in its `/etc/hosts`, with no DNS server.
//! Claude Code talks to Anthropic itself, never through Otterflo's proxies. The network is set for
//! each run on the running machine, and the pins are made again every 10 minutes while runs go.

use crate::e2b::{E2bProvider, E2bSandbox};
use crate::sandbox::SandboxNetwork;
use std::sync::Arc;
use std::time::Duration;
use tokio_util::sync::CancellationToken;

/// Anthropic's hosts a machine reaches on `internal`: Claude Code's model calls and account
/// checks, and its sign-in's exchange and refresh (code.claude.com/docs/en/network-config).
pub const ANTHROPIC_HOSTS: [&str; 3] = ["api.anthropic.com", "claude.ai", "platform.claude.com"];

/// How often the pins are made again while runs go.
pub const REPIN_EVERY: Duration = Duration::from_secs(600);

pub fn anthropic_hosts() -> Vec<String> {
    ANTHROPIC_HOSTS
        .iter()
        .map(|host| host.to_string())
        .collect()
}

/// The machine's network for a run: `internal`, the runner's hosts and Anthropic's, pinned; or
/// `egress`, the internet. A machine never runs with no network: Claude Code needs Anthropic.
pub async fn apply(
    provider: &E2bProvider,
    sandbox: &E2bSandbox,
    network: SandboxNetwork,
) -> Result<(), String> {
    match network {
        SandboxNetwork::Egress => sandbox
            .set_network(None)
            .await
            .map_err(|error| error.message),
        SandboxNetwork::Internal | SandboxNetwork::None => {
            let pins = provider
                .pins_with(&anthropic_hosts())
                .await
                .map_err(|error| error.message)?;
            let hosts: Vec<String> = pins.iter().map(|(host, _)| host.clone()).collect();
            sandbox
                .set_network(Some(&hosts))
                .await
                .map_err(|error| error.message)?;
            sandbox
                .pin_hosts(&pins)
                .await
                .map_err(|error| error.message)
        }
    }
}

/// `NO_PROXY` with Anthropic's hosts added, so Claude Code's own calls never go to the registry
/// proxy, which would refuse them (contracts/agent-runs.md, "Registry proxy").
pub fn no_proxy(existing: Option<&str>) -> String {
    let mut hosts: Vec<String> = existing
        .unwrap_or_default()
        .split(',')
        .map(str::trim)
        .filter(|host| !host.is_empty())
        .map(str::to_string)
        .collect();
    for host in ANTHROPIC_HOSTS {
        if !hosts.iter().any(|known| known.eq_ignore_ascii_case(host)) {
            hosts.push(host.to_string());
        }
    }
    hosts.join(",")
}

/// Pins the machine's hosts again every `REPIN_EVERY` until `stop`, as their addresses can change
/// (an `internal` machine has no DNS server to ask).
pub fn repin_until(provider: Arc<E2bProvider>, sandbox: Arc<E2bSandbox>, stop: CancellationToken) {
    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = stop.cancelled() => return,
                _ = tokio::time::sleep(REPIN_EVERY) => {}
            }
            match provider.pins_with(&anthropic_hosts()).await {
                Ok(pins) => {
                    if let Err(error) = sandbox.pin_hosts(&pins).await {
                        tracing::warn!(
                            "Machine sandbox {}: could not pin its hosts again: {}",
                            crate::sandbox::Sandbox::id(sandbox.as_ref()),
                            error.message
                        );
                    }
                }
                Err(error) => tracing::warn!(
                    "Machine sandbox {}: could not look its hosts up again: {}",
                    crate::sandbox::Sandbox::id(sandbox.as_ref()),
                    error.message
                ),
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adds_anthropics_hosts_to_no_proxy_once() {
        assert_eq!(
            no_proxy(Some("models.otterflo.internal,localhost,127.0.0.1")),
            "models.otterflo.internal,localhost,127.0.0.1,api.anthropic.com,claude.ai,platform.claude.com"
        );
        assert_eq!(
            no_proxy(Some("API.anthropic.com, localhost")),
            "API.anthropic.com,localhost,claude.ai,platform.claude.com"
        );
        assert_eq!(
            no_proxy(None),
            "api.anthropic.com,claude.ai,platform.claude.com"
        );
    }

    #[test]
    fn names_only_anthropics_three_hosts() {
        assert_eq!(
            anthropic_hosts(),
            ["api.anthropic.com", "claude.ai", "platform.claude.com"]
        );
    }
}
