//! How sandboxes reach a runner installed on the host (contracts/run-locations.md, "Sandboxes on
//! a server"), with a network per sandbox (`SANDBOX_NETWORK=per-run`, `SANDBOX_RUNNER_ON_HOST`).
//!
//! In a container, the runner joins each sandbox's network under its proxies' name. On the host
//! there is no container to join, and a sandbox on an `internal` network reaches one host address
//! only: its own network's gateway (checked on Docker 26 under runc and runsc; docker0, the
//! host's other addresses and other networks' gateways are refused). So each sandbox network is
//! made with a known gateway, the proxies' name is pinned to it in the sandbox's `/etc/hosts`, and
//! a relay listens on that gateway, on the proxies' ports, and passes each connection to the
//! proxies on the host's loopback. The proxies themselves listen on `127.0.0.1` only, so nothing
//! of them is on the host's public addresses.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::Mutex;
use std::time::Duration;
use tokio::net::{TcpListener, TcpStream};
use tokio_util::sync::CancellationToken;

/// The relays of a runner on the host: one per sandbox network, on its gateway.
pub struct Relays {
    /// The proxies' ports: the model proxy (with the MCP relay), the registry and git proxies.
    ports: Vec<u16>,
    /// Where the proxies listen.
    to: IpAddr,
    open: Mutex<HashMap<String, CancellationToken>>,
    /// Tests: listen here instead of on the gateway, which a fake network doesn't have.
    listen_on: Option<IpAddr>,
}

impl std::fmt::Debug for Relays {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Relays")
            .field("ports", &self.ports)
            .field("to", &self.to)
            .field("open", &self.open.lock().unwrap().len())
            .finish()
    }
}

/// A network's gateway: the first address of its subnet, `10.214.3.16/28` → `10.214.3.17`.
pub fn gateway_of(subnet: &str) -> Option<Ipv4Addr> {
    let (base, bits) = subnet.split_once('/')?;
    let base: Ipv4Addr = base.parse().ok()?;
    let bits: u32 = bits.parse().ok()?;
    if !(8..=30).contains(&bits) {
        return None;
    }
    let mask = u32::MAX << (32 - bits);
    Some(Ipv4Addr::from((u32::from(base) & mask) + 1))
}

impl Relays {
    pub fn new(ports: Vec<u16>, to: IpAddr) -> Relays {
        let mut ports = ports;
        ports.sort();
        ports.dedup();
        Relays {
            ports,
            to,
            open: Mutex::default(),
            listen_on: None,
        }
    }

    /// For tests: every relay listens on `ip`, whatever the gateway.
    pub fn listening_on(mut self, ip: IpAddr) -> Relays {
        self.listen_on = Some(ip);
        self
    }

    pub fn ports(&self) -> &[u16] {
        &self.ports
    }

    pub fn is_open(&self, network: &str) -> bool {
        self.open.lock().unwrap().contains_key(network)
    }

    /// Listens on `gateway` at every port, for `network`'s sandboxes. Again for a network that
    /// has its relays: nothing. The gateway's address is on the host once Docker made the
    /// network, which may take a moment.
    pub async fn open(&self, network: &str, gateway: IpAddr) -> std::io::Result<()> {
        if self.is_open(network) {
            return Ok(());
        }
        let mut listeners = Vec::new();
        for port in &self.ports {
            let address = SocketAddr::new(self.listen_on.unwrap_or(gateway), *port);
            let mut tries = 0;
            let listener = loop {
                match TcpListener::bind(address).await {
                    Ok(listener) => break listener,
                    // Not on the host yet (the bridge is being set up), or still held by a
                    // relay just closed.
                    Err(error)
                        if matches!(
                            error.kind(),
                            std::io::ErrorKind::AddrNotAvailable | std::io::ErrorKind::AddrInUse
                        ) && tries < 20 =>
                    {
                        tries += 1;
                        tokio::time::sleep(Duration::from_millis(100)).await;
                    }
                    Err(error) => {
                        return Err(std::io::Error::new(
                            error.kind(),
                            format!(
                                "the relay to the runner couldn't listen on {address} ({error})"
                            ),
                        ));
                    }
                }
            };
            listeners.push((listener, *port));
        }
        let stop = CancellationToken::new();
        for (listener, port) in listeners {
            let stop = stop.clone();
            let to = SocketAddr::new(self.to, port);
            tokio::spawn(async move {
                loop {
                    let accepted = tokio::select! {
                        _ = stop.cancelled() => return,
                        accepted = listener.accept() => accepted,
                    };
                    let Ok((mut inbound, _)) = accepted else {
                        tokio::time::sleep(Duration::from_millis(50)).await;
                        continue;
                    };
                    let stop = stop.clone();
                    tokio::spawn(async move {
                        let Ok(mut outbound) = TcpStream::connect(to).await else {
                            return;
                        };
                        let _ = inbound.set_nodelay(true);
                        let _ = outbound.set_nodelay(true);
                        tokio::select! {
                            _ = stop.cancelled() => {}
                            _ = tokio::io::copy_bidirectional(&mut inbound, &mut outbound) => {}
                        }
                    });
                }
            });
        }
        self.open.lock().unwrap().insert(network.to_string(), stop);
        Ok(())
    }

    /// Stops every relay: the runner is stopping.
    pub fn close_all(&self) {
        for (_, stop) in self.open.lock().unwrap().drain() {
            stop.cancel();
        }
    }

    /// Stops listening for a network that is gone, and ends its connections.
    pub fn close(&self, network: &str) {
        if let Some(stop) = self.open.lock().unwrap().remove(network) {
            stop.cancel();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_networks_gateway_is_its_first_address() {
        assert_eq!(
            gateway_of("10.214.0.0/28"),
            Some(Ipv4Addr::new(10, 214, 0, 1))
        );
        assert_eq!(
            gateway_of("10.214.3.16/28"),
            Some(Ipv4Addr::new(10, 214, 3, 17))
        );
        assert_eq!(
            gateway_of("10.214.3.21/28"),
            Some(Ipv4Addr::new(10, 214, 3, 17))
        );
        assert_eq!(gateway_of("10.0.0.0/31"), None);
        assert_eq!(gateway_of("not a subnet"), None);
    }

    /// An echo server on loopback standing in for a proxy.
    #[cfg(target_os = "linux")]
    async fn echo() -> u16 {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 64];
                    while let Ok(n) = stream.read(&mut buf).await {
                        if n == 0 || stream.write_all(&buf[..n]).await.is_err() {
                            return;
                        }
                    }
                });
            }
        });
        port
    }

    /// Linux has all of 127.0.0.0/8 on its loopback, so 127.0.0.2 stands in for a gateway
    /// (macOS has only 127.0.0.1; `make test` runs this on Linux).
    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn relays_a_networks_gateway_to_the_proxies_and_stops_when_closed() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let proxy = echo().await;
        let relays = Relays::new(vec![proxy, proxy], IpAddr::V4(Ipv4Addr::LOCALHOST));
        assert_eq!(relays.ports(), &[proxy]);
        let gateway = IpAddr::V4(Ipv4Addr::new(127, 0, 0, 2));
        relays.open("run-net", gateway).await.unwrap();
        relays.open("run-net", gateway).await.unwrap();
        assert!(relays.is_open("run-net"));
        let mut stream = TcpStream::connect(SocketAddr::new(gateway, proxy))
            .await
            .unwrap();
        stream.write_all(b"hello").await.unwrap();
        let mut buf = [0u8; 5];
        stream.read_exact(&mut buf).await.unwrap();
        assert_eq!(&buf, b"hello");
        relays.close("run-net");
        assert!(!relays.is_open("run-net"));
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(
            TcpStream::connect(SocketAddr::new(gateway, proxy))
                .await
                .is_err(),
            "closed"
        );
    }

    #[tokio::test]
    async fn says_which_address_it_couldnt_listen_on() {
        let relays = Relays::new(vec![4310], IpAddr::V4(Ipv4Addr::LOCALHOST));
        // TEST-NET-1: never on this machine.
        let error = relays
            .open("run-net", IpAddr::V4(Ipv4Addr::new(192, 0, 2, 1)))
            .await
            .unwrap_err();
        assert!(error.to_string().contains("192.0.2.1:4310"), "{error}");
        assert!(!relays.is_open("run-net"));
    }
}
