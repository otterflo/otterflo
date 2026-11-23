//! The runner's configuration, from the environment. README.md lists the variables.

use crate::coding::DevKeys;
use std::collections::HashMap;

/// No Debug: it holds the service token and the development keys.
#[derive(Clone)]
pub struct Config {
    /// The product API, as the runner reaches it (its /internal routes).
    pub api_url: String,
    /// Shared secret for the API's /internal/runs routes. Must match the API's.
    pub service_token: String,
    pub redis_url: String,
    /// This runner's name in the consumer groups and on its sandboxes. Keep it stable.
    pub consumer: String,
    /// Runs at work at once. A run waiting for a person takes no place.
    pub concurrency: usize,
    pub allow_private: bool,
    pub keys: DevKeys,
    pub docker_host: Option<String>,
    /// A network per sandbox, with the MCP gateway and this runner on it.
    pub per_run: bool,
    pub mcp_gateway: Option<String>,
    /// This runner's container, which each sandbox network gets as the model proxy's host.
    pub runner_container: String,
    pub subnets: String,
    /// The most a sandbox may reach: true lets runs whose webfetch rule is Allowed reach the internet.
    pub egress: bool,
    pub egress_network: String,
    /// The Otterflo MCP endpoint as sandboxes reach it.
    pub mcp_url: Option<String>,
    pub extra_hosts: Vec<String>,
    /// Images by harness id, over the defaults.
    pub images: Option<String>,
    pub proxy_host: String,
    pub proxy_port: u16,
    /// The model proxy as sandboxes reach it.
    pub proxy_url: String,
    /// Where the proxy sends Anthropic calls. Tests point it at a scripted model.
    pub anthropic_url: String,
    /// The switch: the runner takes coding agents' runs only with `rust`.
    pub coding_runner: String,
}

impl std::fmt::Debug for DevKeys {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DevKeys")
            .field("anthropic", &self.anthropic.is_some())
            .field("openai", &self.openai.is_some())
            .finish()
    }
}

/// This machine's name: the container's id in Docker.
pub fn hostname() -> String {
    std::env::var("HOSTNAME")
        .ok()
        .filter(|h| !h.trim().is_empty())
        .or_else(|| {
            std::fs::read_to_string("/etc/hostname")
                .ok()
                .map(|h| h.trim().to_string())
                .filter(|h| !h.is_empty())
        })
        .unwrap_or_else(|| "local".into())
}

fn container_name(value: &str) -> bool {
    let mut chars = value.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphanumeric())
        && chars.all(|c| c.is_ascii_alphanumeric() || "_.-".contains(c))
        && value.len() <= 128
}

fn http_url(value: &str) -> Option<String> {
    let url = reqwest::Url::parse(value).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| value.trim_end_matches('/').to_string())
}

impl Config {
    /// Reads the configuration. Empty values count as unset. One error lists every problem.
    pub fn from_vars(vars: &HashMap<String, String>) -> Result<Config, String> {
        let var = |name: &str| {
            vars.get(name)
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
        };
        let mut problems = Vec::new();
        let flag = |name: &str, fallback: bool, problems: &mut Vec<String>| match var(name)
            .map(|v| v.to_lowercase())
        {
            None => fallback,
            Some(v) if v == "true" => true,
            Some(v) if v == "false" => false,
            Some(_) => {
                problems.push(format!("{name}: must be true or false"));
                fallback
            }
        };
        let url = |name: &str, fallback: Option<&str>, problems: &mut Vec<String>| match var(name)
            .or(fallback.map(str::to_string))
        {
            None => None,
            Some(value) => match http_url(&value) {
                Some(url) => Some(url),
                None => {
                    problems.push(format!("{name}: must be an http(s) URL"));
                    None
                }
            },
        };
        let api_url = url(
            "API_INTERNAL_URL",
            Some("http://localhost:4302"),
            &mut problems,
        )
        .unwrap_or_default();
        let service_token = var("AGENTS_SERVICE_TOKEN").unwrap_or_default();
        if service_token.len() < 16 {
            problems.push("AGENTS_SERVICE_TOKEN: must be at least 16 characters".into());
        }
        let redis_url = var("REDIS_URL").unwrap_or_default();
        if redis_url.is_empty() {
            problems.push("REDIS_URL: is not set".into());
        }
        let concurrency = match var("RUNNER_CONCURRENCY").map(|v| v.parse::<usize>()) {
            None => 4,
            Some(Ok(n)) if (1..=100).contains(&n) => n,
            Some(_) => {
                problems.push("RUNNER_CONCURRENCY: must be a whole number from 1 to 100".into());
                4
            }
        };
        let per_run = match var("SANDBOX_NETWORK").as_deref() {
            None => false,
            Some("per-run") => true,
            Some(_) => {
                problems.push("SANDBOX_NETWORK: must be per-run (each sandbox gets a network of its own), or unset".into());
                false
            }
        };
        let mcp_gateway = var("SANDBOX_MCP_GATEWAY");
        if mcp_gateway.as_deref().is_some_and(|g| !container_name(g)) {
            problems.push("SANDBOX_MCP_GATEWAY: must be a Docker container name or id".into());
        }
        let runner_container = var("SANDBOX_RUNNER_CONTAINER").unwrap_or_else(hostname);
        if !container_name(&runner_container) {
            problems.push("SANDBOX_RUNNER_CONTAINER: must be a Docker container name or id".into());
        }
        let egress_network = var("SANDBOX_EGRESS_NETWORK")
            .unwrap_or_else(|| crate::docker::DEFAULT_EGRESS_NETWORK.into());
        if !container_name(&egress_network) {
            problems.push("SANDBOX_EGRESS_NETWORK: must be a Docker network name".into());
        }
        let mcp_url = url("SANDBOX_MCP_URL", None, &mut problems);
        let proxy_url = url("MODEL_PROXY_URL", None, &mut problems);
        if proxy_url.is_none() && var("MODEL_PROXY_URL").is_none() {
            problems.push("MODEL_PROXY_URL: set it to the model proxy as sandboxes reach it, such as http://models.otterflo.internal:4310".into());
        }
        if per_run {
            if mcp_gateway.is_none() {
                problems.push("SANDBOX_MCP_GATEWAY: name the MCP gateway's container, with SANDBOX_NETWORK=per-run".into());
            }
            if mcp_url.is_none() {
                problems.push("SANDBOX_MCP_URL: set it to the MCP gateway as sandboxes reach it, with SANDBOX_NETWORK=per-run".into());
            }
        }
        let proxy_port = match var("MODEL_PROXY_PORT").map(|v| v.parse::<u16>()) {
            None => 4310,
            Some(Ok(port)) => port,
            Some(Err(_)) => {
                problems.push("MODEL_PROXY_PORT: must be a port number".into());
                4310
            }
        };
        let anthropic_url = url(
            "MODEL_PROXY_ANTHROPIC_URL",
            Some("https://api.anthropic.com"),
            &mut problems,
        )
        .unwrap_or_default();
        let coding_runner = var("CODING_RUNNER").unwrap_or_else(|| "ts".into());
        if coding_runner != "ts" && coding_runner != "rust" {
            problems.push("CODING_RUNNER: must be ts or rust".into());
        }
        let config = Config {
            api_url,
            service_token,
            redis_url,
            consumer: var("RUNNER_CONSUMER").unwrap_or_else(|| format!("runner-{}", hostname())),
            concurrency,
            allow_private: flag("ALLOW_PRIVATE_MODEL_ENDPOINTS", true, &mut problems),
            keys: DevKeys {
                anthropic: var("ANTHROPIC_API_KEY"),
                openai: var("OPENAI_API_KEY"),
            },
            docker_host: var("DOCKER_HOST"),
            per_run,
            mcp_gateway,
            runner_container,
            subnets: var("SANDBOX_SUBNETS")
                .unwrap_or_else(|| crate::docker::DEFAULT_RUN_SUBNETS.into()),
            egress: flag("SANDBOX_EGRESS", false, &mut problems),
            egress_network,
            mcp_url,
            extra_hosts: var("SANDBOX_EXTRA_HOSTS")
                .map(|v| {
                    v.split(',')
                        .map(|h| h.trim().to_string())
                        .filter(|h| !h.is_empty())
                        .collect()
                })
                .unwrap_or_default(),
            images: var("SANDBOX_IMAGES"),
            proxy_host: var("MODEL_PROXY_HOST").unwrap_or_else(|| "127.0.0.1".into()),
            proxy_port,
            proxy_url: proxy_url.unwrap_or_default(),
            anthropic_url,
            coding_runner,
        };
        if config.per_run && crate::docker::SubnetPool::parse(&config.subnets).is_err() {
            problems.push(format!(
                "SANDBOX_SUBNETS: {} is not an IPv4 range of /8 to /28",
                config.subnets
            ));
        }
        if problems.is_empty() {
            Ok(config)
        } else {
            Err(format!(
                "Invalid environment (see apps/runner/README.md):\n  {}",
                problems.join("\n  ")
            ))
        }
    }

    pub fn from_env() -> Result<Config, String> {
        Config::from_vars(&std::env::vars().collect())
    }

    /// The host name in a URL, such as models.otterflo.internal.
    pub fn host_of(url: &str) -> Option<String> {
        reqwest::Url::parse(url)
            .ok()
            .and_then(|u| u.host_str().map(str::to_string))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vars(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    const BASE: [(&str, &str); 3] = [
        ("AGENTS_SERVICE_TOKEN", "a-local-only-token"),
        ("REDIS_URL", "redis://localhost:4379"),
        ("MODEL_PROXY_URL", "http://models.otterflo.internal:4310/"),
    ];

    #[test]
    fn needs_the_service_token_redis_and_the_proxy_address() {
        let config = Config::from_vars(&vars(&BASE)).unwrap();
        assert_eq!(config.api_url, "http://localhost:4302");
        assert_eq!(config.proxy_url, "http://models.otterflo.internal:4310");
        assert_eq!(
            (
                config.concurrency,
                config.proxy_port,
                config.egress,
                config.per_run
            ),
            (4, 4310, false, false)
        );
        assert_eq!(config.coding_runner, "ts");
        assert!(config.consumer.starts_with("runner-"));
        let error = Config::from_vars(&HashMap::new()).err().unwrap();
        assert!(
            error.contains("AGENTS_SERVICE_TOKEN")
                && error.contains("REDIS_URL")
                && error.contains("MODEL_PROXY_URL"),
            "{error}"
        );
    }

    #[test]
    fn needs_the_gateway_and_its_address_for_a_network_per_sandbox() {
        let mut with = vars(&BASE);
        with.insert("SANDBOX_NETWORK".into(), "per-run".into());
        let error = Config::from_vars(&with).err().unwrap();
        assert!(error.contains("SANDBOX_MCP_GATEWAY") && error.contains("SANDBOX_MCP_URL"));
        with.insert(
            "SANDBOX_MCP_GATEWAY".into(),
            "otterflo-mcp-gateway-1".into(),
        );
        with.insert(
            "SANDBOX_MCP_URL".into(),
            "http://mcp.otterflo.internal/mcp".into(),
        );
        with.insert(
            "SANDBOX_RUNNER_CONTAINER".into(),
            "otterflo-runner-1".into(),
        );
        with.insert("CODING_RUNNER".into(), "rust".into());
        let config = Config::from_vars(&with).unwrap();
        assert!(config.per_run);
        assert_eq!(config.subnets, "10.213.0.0/16");
        assert_eq!(
            Config::host_of(&config.proxy_url).as_deref(),
            Some("models.otterflo.internal")
        );
        assert_eq!(
            Config::host_of(config.mcp_url.as_deref().unwrap()).as_deref(),
            Some("mcp.otterflo.internal")
        );
        with.insert("SANDBOX_NETWORK".into(), "otterflo-sandbox".into());
        assert!(
            Config::from_vars(&with)
                .err()
                .unwrap()
                .contains("SANDBOX_NETWORK: must be per-run")
        );
        with.insert("SANDBOX_NETWORK".into(), "per-run".into());
        with.insert("SANDBOX_SUBNETS".into(), "10.0.0.0/30".into());
        assert!(
            Config::from_vars(&with)
                .err()
                .unwrap()
                .contains("SANDBOX_SUBNETS")
        );
    }

    #[test]
    fn reads_flags_and_numbers_plainly() {
        let mut with = vars(&BASE);
        with.insert("SANDBOX_EGRESS".into(), "TRUE".into());
        with.insert("ALLOW_PRIVATE_MODEL_ENDPOINTS".into(), "false".into());
        with.insert("OPENAI_API_KEY".into(), "".into());
        let config = Config::from_vars(&with).unwrap();
        assert!(config.egress && !config.allow_private);
        assert!(config.keys.openai.is_none());
        with.insert("RUNNER_CONCURRENCY".into(), "0".into());
        with.insert("CODING_RUNNER".into(), "go".into());
        let error = Config::from_vars(&with).err().unwrap();
        assert!(error.contains("RUNNER_CONCURRENCY") && error.contains("CODING_RUNNER"));
    }
}
