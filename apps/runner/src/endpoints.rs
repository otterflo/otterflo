//! Addresses off the public internet: model endpoints with `ALLOW_PRIVATE_MODEL_ENDPOINTS=false`,
//! data sources with `ALLOW_PRIVATE_SOURCES=false`, the registry proxy's upstreams and E2B's
//! pinned hosts. What counts is `packages/net-policy/blocked.json`, read as the runner builds: the
//! product API and the web app import the same file (`@otterflo/net-policy`), and every side's
//! tests read the same cases (`packages/net-policy/cases.json`).

use std::net::IpAddr;
use std::sync::LazyLock;

use serde::Deserialize;

/// The rules and their networks (its `rules` say how they apply).
const BLOCKED_JSON: &str = include_str!("../../../packages/net-policy/blocked.json");

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BlockedFile {
    ipv4: Vec<Entry>,
    ipv6: Vec<Entry>,
    ipv4_in_ipv6: Vec<Entry>,
    ipv6_internet: Entry,
    internal_names: InternalNames,
}

#[derive(Deserialize)]
struct Entry {
    network: String,
}

#[derive(Deserialize)]
struct InternalNames {
    endings: Vec<String>,
}

/// blocked.json, read: networks as (address, prefix length).
struct Blocked {
    ipv4: Vec<(u32, u32)>,
    ipv6: Vec<(u128, u32)>,
    ipv4_in_ipv6: Vec<(u128, u32)>,
    ipv6_internet: (u128, u32),
    endings: Vec<String>,
}

static BLOCKED: LazyLock<Blocked> =
    LazyLock::new(|| Blocked::read(BLOCKED_JSON).expect("packages/net-policy/blocked.json"));

impl Blocked {
    fn read(json: &str) -> Result<Self, String> {
        let file: BlockedFile = serde_json::from_str(json).map_err(|e| e.to_string())?;
        let ipv4 = |entry: &Entry| match network(&entry.network)? {
            (IpAddr::V4(address), prefix) => Ok((u32::from(address), prefix)),
            _ => Err(format!("{} is not an IPv4 network", entry.network)),
        };
        let ipv6 = |entry: &Entry| match network(&entry.network)? {
            (IpAddr::V6(address), prefix) => Ok((u128::from(address), prefix)),
            _ => Err(format!("{} is not an IPv6 network", entry.network)),
        };
        let ipv4_in_ipv6 = file
            .ipv4_in_ipv6
            .iter()
            .map(|entry| match ipv6(entry)? {
                (_, 96) => ipv6(entry),
                _ => Err(format!(
                    "{} must be a /96 to carry an IPv4 address",
                    entry.network
                )),
            })
            .collect::<Result<_, _>>()?;
        Ok(Self {
            ipv4: file.ipv4.iter().map(ipv4).collect::<Result<_, _>>()?,
            ipv6: file.ipv6.iter().map(ipv6).collect::<Result<_, _>>()?,
            ipv4_in_ipv6,
            ipv6_internet: ipv6(&file.ipv6_internet)?,
            endings: file.internal_names.endings,
        })
    }

    fn ipv4_private(&self, value: u32) -> bool {
        self.ipv4
            .iter()
            .any(|(network, prefix)| value & v4_mask(*prefix) == network & v4_mask(*prefix))
    }
}

/// `10.0.0.0/8` or `fc00::/7`, with no bits set past its prefix.
fn network(cidr: &str) -> Result<(IpAddr, u32), String> {
    let invalid = || format!("{cidr} is not a network");
    let (address, prefix) = cidr.split_once('/').ok_or_else(invalid)?;
    let address: IpAddr = address.parse().map_err(|_| invalid())?;
    let prefix: u32 = prefix.parse().map_err(|_| invalid())?;
    let clear = match address {
        IpAddr::V4(v4) if prefix <= 32 => u32::from(v4) & !v4_mask(prefix) == 0,
        IpAddr::V6(v6) if prefix <= 128 => u128::from(v6) & !v6_mask(prefix) == 0,
        _ => return Err(invalid()),
    };
    if !clear {
        return Err(format!("{cidr} has bits set past its prefix"));
    }
    Ok((address, prefix))
}

fn v4_mask(prefix: u32) -> u32 {
    u32::MAX.checked_shl(32 - prefix).unwrap_or(0)
}

fn v6_mask(prefix: u32) -> u128 {
    u128::MAX.checked_shl(128 - prefix).unwrap_or(0)
}

fn in_v6(value: u128, (network, prefix): (u128, u32)) -> bool {
    value & v6_mask(prefix) == network & v6_mask(prefix)
}

/// Whether an address is off the public internet: private, loopback, link-local, documentation,
/// reserved and the like. An IPv6 address that carries an IPv4 one (IPv4-mapped, NAT64) is judged
/// by it; any other IPv6 address outside 2000::/3 is private.
pub fn is_private(address: IpAddr) -> bool {
    let blocked = &*BLOCKED;
    match address {
        IpAddr::V4(v4) => blocked.ipv4_private(u32::from(v4)),
        IpAddr::V6(v6) => {
            let value = u128::from(v6);
            if blocked
                .ipv4_in_ipv6
                .iter()
                .any(|carrier| in_v6(value, *carrier))
            {
                // The IPv4 address is the last 32 bits.
                return blocked.ipv4_private(value as u32);
            }
            blocked.ipv6.iter().any(|network| in_v6(value, *network))
                || !in_v6(value, blocked.ipv6_internet)
        }
    }
}

/// Whether a host name only means something inside a network: a name of one label (`db`), or
/// one with an internal ending (`localhost`, `printer.local`), in any case, with or without a
/// final dot. An IP address is no name. The API's web_fetch and company lookup refuse these
/// names before any lookup; the runner's own checks judge the addresses a name resolves to.
pub fn is_internal_name(host: &str) -> bool {
    let name = host.trim_end_matches('.').to_lowercase();
    if name.is_empty() || name.parse::<IpAddr>().is_ok() {
        return false;
    }
    !name.contains('.')
        || BLOCKED.endings.iter().any(|ending| {
            name == *ending
                || name
                    .strip_suffix(ending.as_str())
                    .is_some_and(|rest| rest.ends_with('.'))
        })
}

/// Whether a host as written in a URL (an IP literal, maybe in brackets, maybe with a zone) is private.
pub fn is_private_literal(host: &str) -> Option<bool> {
    let host = host.trim_start_matches('[').trim_end_matches(']');
    // An address with a zone (fe80::1%en0) is private, whatever the address (blocked.json's rules).
    if host.contains('%') {
        return Some(true);
    }
    host.parse::<IpAddr>().ok().map(is_private)
}

pub fn private_message(shown: &str) -> String {
    format!(
        "{shown} is on a private network. This server doesn't allow model endpoints on private networks."
    )
}

/// Why a model endpoint can't be used when private endpoints are off, or None when it can. A
/// host counts as private when any of its addresses is.
pub async fn private_endpoint_problem(base_url: &str) -> Option<String> {
    let Ok(url) = reqwest::Url::parse(base_url) else {
        return Some(format!("{base_url} is not a valid address."));
    };
    let host = url
        .host_str()
        .unwrap_or("")
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_string();
    if let Some(private) = is_private_literal(&host) {
        return private.then(|| private_message(&host));
    }
    let addresses: Vec<IpAddr> = match tokio::net::lookup_host((host.as_str(), 0)).await {
        Ok(found) => found.map(|address| address.ip()).collect(),
        Err(_) => return Some(format!("The address of {host} could not be found.")),
    };
    if addresses.is_empty() {
        return Some(format!("The address of {host} could not be found."));
    }
    addresses
        .iter()
        .find(|address| is_private(**address))
        .map(|found| private_message(&format!("{host} ({found})")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct Cases {
        addresses: Vec<AddressCase>,
        hosts: Vec<HostCase>,
    }

    #[derive(Deserialize)]
    struct AddressCase {
        address: String,
        private: bool,
    }

    #[derive(Deserialize)]
    struct HostCase {
        host: String,
        internal: bool,
    }

    /// The cases the API's and the web app's tests read too.
    fn cases() -> Cases {
        serde_json::from_str(include_str!("../../../packages/net-policy/cases.json")).unwrap()
    }

    #[test]
    fn reads_the_shared_file() {
        let blocked = Blocked::read(BLOCKED_JSON).unwrap();
        assert_eq!(blocked.ipv4.len(), 15);
        assert_eq!(blocked.ipv6.len(), 16);
        assert_eq!(blocked.ipv4_in_ipv6.len(), 2);
        assert_eq!(blocked.ipv6_internet, (0x2000 << 112, 3));
        assert!(blocked.endings.iter().any(|ending| ending == "home.arpa"));
        // What it refuses to read.
        for (cidr, error) in [
            ("10.0.0.1/8", "10.0.0.1/8 has bits set past its prefix"),
            ("fc00::1/7", "fc00::1/7 has bits set past its prefix"),
            ("10.0.0.0/33", "10.0.0.0/33 is not a network"),
            ("10.0.0.0", "10.0.0.0 is not a network"),
        ] {
            assert_eq!(network(cidr).unwrap_err(), error);
        }
        let carrier = BLOCKED_JSON.replace("\"::ffff:0:0/96\"", "\"::ffff:0:0/112\"");
        assert!(
            Blocked::read(&carrier)
                .err()
                .unwrap()
                .contains("must be a /96")
        );
    }

    #[test]
    fn judges_addresses_as_the_shared_cases_say() {
        let cases = cases().addresses;
        assert!(cases.len() > 80);
        for case in cases {
            assert_eq!(
                is_private_literal(&case.address),
                Some(case.private),
                "{}",
                case.address
            );
        }
        // As a URL writes them, too.
        assert_eq!(is_private_literal("[::1]"), Some(true));
        assert_eq!(is_private_literal("[2606:4700:4700::1111]"), Some(false));
        assert_eq!(is_private_literal("api.example.com"), None);
    }

    #[test]
    fn judges_names_as_the_shared_cases_say() {
        let cases = cases().hosts;
        assert!(cases.len() > 20);
        for case in cases {
            assert_eq!(is_internal_name(&case.host), case.internal, "{}", case.host);
        }
        assert!(!is_internal_name("10.0.0.1"));
        assert!(!is_internal_name("::1"));
        assert!(!is_internal_name(""));
    }

    #[tokio::test]
    async fn says_why_an_endpoint_is_refused() {
        assert_eq!(
            private_endpoint_problem("http://127.0.0.1:11434/v1")
                .await
                .as_deref(),
            Some(
                "127.0.0.1 is on a private network. This server doesn't allow model endpoints on private networks."
            )
        );
        assert!(
            private_endpoint_problem("http://localhost:11434/v1")
                .await
                .unwrap()
                .starts_with("localhost (")
        );
        assert_eq!(
            private_endpoint_problem("not a url").await.as_deref(),
            Some("not a url is not a valid address.")
        );
        assert_eq!(private_endpoint_problem("https://8.8.8.8/v1").await, None);
    }
}
