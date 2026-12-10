//! Model endpoints on private networks, for `ALLOW_PRIVATE_MODEL_ENDPOINTS=false`. Kept in step
//! with the API's `model-providers/lib/private-endpoints.ts`.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

/// IPv4: "this network", private, shared (carrier-grade NAT), loopback, link-local (where cloud
/// metadata lives), IETF protocol assignments, the documentation networks, the old 6to4 relays,
/// benchmarking, multicast and reserved: the ranges Otterflo Cloud's web service refuses too.
const BLOCKED_V4: [([u8; 4], u32); 15] = [
    ([0, 0, 0, 0], 8),
    ([10, 0, 0, 0], 8),
    ([100, 64, 0, 0], 10),
    ([127, 0, 0, 0], 8),
    ([169, 254, 0, 0], 16),
    ([172, 16, 0, 0], 12),
    ([192, 0, 0, 0], 24),
    ([192, 0, 2, 0], 24),
    ([192, 88, 99, 0], 24),
    ([192, 168, 0, 0], 16),
    ([198, 18, 0, 0], 15),
    ([198, 51, 100, 0], 24),
    ([203, 0, 113, 0], 24),
    ([224, 0, 0, 0], 4),
    ([240, 0, 0, 0], 4),
];

/// IPv6: unspecified, loopback, IPv4-compatible and IPv4-translated forms, local NAT64, discard,
/// Teredo and the other IETF assignments, documentation (both), 6to4, segment routing, unique
/// local, link-local, old site-local and multicast.
const BLOCKED_V6: [([u16; 8], u32); 16] = [
    ([0, 0, 0, 0, 0, 0, 0, 0], 128),
    ([0, 0, 0, 0, 0, 0, 0, 1], 128),
    ([0, 0, 0, 0, 0, 0, 0, 0], 96),
    ([0, 0, 0, 0, 0xffff, 0, 0, 0], 96),
    ([0x64, 0xff9b, 1, 0, 0, 0, 0, 0], 48),
    ([0x100, 0, 0, 0, 0, 0, 0, 0], 64),
    ([0x2001, 0, 0, 0, 0, 0, 0, 0], 23),
    ([0x2001, 0, 0, 0, 0, 0, 0, 0], 32),
    ([0x2001, 0xdb8, 0, 0, 0, 0, 0, 0], 32),
    ([0x2002, 0, 0, 0, 0, 0, 0, 0], 16),
    ([0x3fff, 0, 0, 0, 0, 0, 0, 0], 20),
    ([0x5f00, 0, 0, 0, 0, 0, 0, 0], 16),
    ([0xfc00, 0, 0, 0, 0, 0, 0, 0], 7),
    ([0xfe80, 0, 0, 0, 0, 0, 0, 0], 10),
    ([0xfec0, 0, 0, 0, 0, 0, 0, 0], 10),
    ([0xff00, 0, 0, 0, 0, 0, 0, 0], 8),
];

fn v4_blocked(address: Ipv4Addr) -> bool {
    let value = u32::from(address);
    BLOCKED_V4.iter().any(|(network, prefix)| {
        let mask = if *prefix == 0 {
            0
        } else {
            u32::MAX << (32 - prefix)
        };
        value & mask == u32::from(Ipv4Addr::from(*network)) & mask
    })
}

fn in_v6(value: u128, network: [u16; 8], prefix: u32) -> bool {
    let mask = if prefix == 0 {
        0
    } else {
        u128::MAX << (128 - prefix)
    };
    value & mask == u128::from(Ipv6Addr::from(network)) & mask
}

fn v6_blocked(address: Ipv6Addr) -> bool {
    let value = u128::from(address);
    BLOCKED_V6
        .iter()
        .any(|(network, prefix)| in_v6(value, *network, *prefix))
        // Outside 2000::/3 nothing is allocated for the internet.
        || !in_v6(value, [0x2000, 0, 0, 0, 0, 0, 0, 0], 3)
}

/// The IPv4 address an IPv4-mapped (::ffff:0:0/96) or NAT64 (64:ff9b::/96) address stands for:
/// those are judged by it.
fn embedded_v4(address: Ipv6Addr) -> Option<Ipv4Addr> {
    let g = address.segments();
    let v4 = |high: u16, low: u16| {
        Ipv4Addr::new((high >> 8) as u8, high as u8, (low >> 8) as u8, low as u8)
    };
    if g[..5].iter().all(|x| *x == 0) && g[5] == 0xffff {
        return Some(v4(g[6], g[7]));
    }
    if g[0] == 0x64 && g[1] == 0xff9b && g[2..6].iter().all(|x| *x == 0) {
        return Some(v4(g[6], g[7]));
    }
    None
}

/// Whether an address is off the public internet: private, loopback, link-local, reserved and the like.
pub fn is_private(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(v4) => v4_blocked(v4),
        IpAddr::V6(v6) => match embedded_v4(v6) {
            Some(v4) => v4_blocked(v4),
            None => v6_blocked(v6),
        },
    }
}

/// Whether a host as written in a URL (an IP literal, maybe in brackets, maybe with a zone) is private.
pub fn is_private_literal(host: &str) -> Option<bool> {
    let host = host.trim_start_matches('[').trim_end_matches(']');
    // A zone (fe80::1%en0) only goes with link-local addresses.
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

    fn private(address: &str) -> bool {
        is_private_literal(address).unwrap()
    }

    #[test]
    fn knows_private_addresses_in_ipv4_and_ipv6() {
        for address in [
            "127.0.0.1",
            "10.1.2.3",
            "172.16.0.1",
            "172.31.255.255",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "224.0.0.1",
            "255.255.255.255",
            "198.18.0.1",
            "::1",
            "::",
            "fc00::1",
            "fd12:3456::1",
            "fe80::1",
            "fe80::1%en0",
            "ff02::1",
            "::ffff:127.0.0.1",
            "::ffff:10.0.0.1",
            "64:ff9b::a00:1",
            "2002:a00:1::",
            "[::1]",
            // The ranges Otterflo Cloud's web service refuses too: documentation, 6to4 relays and
            // 6to4 whatever it carries, IPv4-translated and -compatible, local NAT64, Teredo,
            // documentation in IPv6 (both), segment routing, and anything outside 2000::/3.
            "192.0.2.1",
            "198.51.100.9",
            "203.0.113.7",
            "192.88.99.1",
            "2002:808:808::",
            "::ffff:0:7f00:1",
            "::808:808",
            "64:ff9b:1::a00:7",
            "2001:0:4136:e378:8000:63bf:3fff:fdd2",
            "2001:db8::1",
            "3fff::1",
            "5f00::1",
            "4000::1",
        ] {
            assert!(private(address), "{address}");
        }
        for address in [
            "8.8.8.8",
            "1.1.1.1",
            "172.32.0.1",
            "100.128.0.1",
            "93.184.215.14",
            "2606:4700::1111",
            "::ffff:8.8.8.8",
            "64:ff9b::808:808",
        ] {
            assert!(!private(address), "{address}");
        }
        assert_eq!(is_private_literal("api.example.com"), None);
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
