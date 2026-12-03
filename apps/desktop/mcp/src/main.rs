//! `otterflo-mcp`: the stdio MCP server every pointer file starts on a Mac with the Otterflo app
//! (contracts/agents-anywhere.md, "Through the Otterflo app on this Mac").
//!
//! `otterflo-mcp --user <userId> --workspace <workspaceId> --agent <agent>`: it asks the app for a
//! short-lived access token over `~/Library/Application Support/Otterflo/mcp.sock` (opening the
//! app when it isn't running), and bridges the agent's stdio to the workspace's Streamable HTTP
//! address with it (src/bridge.rs). Its own messages go to stderr, never a token.

use std::time::Duration;

use otterflo_mcp::bridge::{self, Options};

/// How long the app has to start and open its socket.
const WAIT_FOR_APP: Duration = Duration::from_secs(20);

fn main() {
    let args = match otterflo_mcp::parse_args(std::env::args().skip(1)) {
        Ok(args) => args,
        Err(message) => {
            eprintln!("otterflo-mcp: {message}");
            std::process::exit(2);
        }
    };
    let Some(home) = std::env::home_dir() else {
        eprintln!("otterflo-mcp: no home folder");
        std::process::exit(1);
    };
    let options = Options {
        args,
        cwd: std::env::current_dir().map(|dir| dir.display().to_string()).unwrap_or_default(),
        socket: home.join(otterflo_mcp::DIR).join(otterflo_mcp::SOCKET_NAME),
        launch: Some(["/usr/bin/open", "-g", "-b", otterflo_mcp::APP_BUNDLE_ID].into_iter().map(str::to_string).collect()),
        wait_for_app: WAIT_FOR_APP,
        user_agent: format!("otterflo-mcp/{}", env!("CARGO_PKG_VERSION")),
    };
    let runtime = match tokio::runtime::Builder::new_current_thread().enable_all().build() {
        Ok(runtime) => runtime,
        Err(error) => {
            eprintln!("otterflo-mcp: {error}");
            std::process::exit(1);
        }
    };
    let input = tokio::io::BufReader::new(tokio::io::stdin());
    let code = match runtime.block_on(bridge::run(options, input, tokio::io::stdout())) {
        Ok(()) => 0,
        Err(error) => {
            eprintln!("otterflo-mcp: {error}");
            1
        }
    };
    // Not waiting for the runtime's blocking reader of stdin.
    std::process::exit(code);
}
