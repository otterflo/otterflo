//! `otterflo-mcp`: the stdio MCP server every pointer file starts on a computer with the Otterflo
//! app (contracts/agents-anywhere.md, "Through the Otterflo app on this Mac").
//!
//! `otterflo-mcp --user <userId> --workspace <workspaceId> --agent <agent>`: it asks the app for a
//! short-lived access token over its local endpoint (`~/Library/Application Support/Otterflo/mcp.sock`
//! on a Mac; src/local.rs on every OS), opening the app when it isn't running, and bridges the
//! agent's stdio to the workspace's Streamable HTTP address with it (src/bridge.rs). Its own
//! messages go to stderr, never a token.
//!
//! With `--local <serverId>`, it starts one of the person's own MCP servers on this computer
//! instead, as the app says to (src/launch.rs).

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
    let dir = otterflo_hook::helper_dir(&home);
    let options = Options {
        args,
        cwd: std::env::current_dir().map(|dir| dir.display().to_string()).unwrap_or_default(),
        endpoint: otterflo_mcp::local::Endpoint::in_dir(&dir, otterflo_mcp::ENDPOINT),
        launch: launch(&dir),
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
    if options.args.local.is_some() {
        let launch = runtime.block_on(otterflo_mcp::launch::resolve(&options));
        drop(runtime);
        let message = match launch {
            Ok(launch) => otterflo_mcp::launch::run(&launch),
            Err(message) => message,
        };
        eprintln!("otterflo-mcp: {message}");
        std::process::exit(1);
    }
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

/// How to start the app when it isn't running: by its bundle id on a Mac.
#[cfg(target_os = "macos")]
fn launch(_dir: &std::path::Path) -> Option<Vec<String>> {
    Some(["/usr/bin/open", "-g", "-b", otterflo_mcp::APP_BUNDLE_ID].into_iter().map(str::to_string).collect())
}

/// How to start the app when it isn't running: the path it wrote at its last start (an AppImage
/// moves), else the app beside this helper.
#[cfg(not(target_os = "macos"))]
fn launch(dir: &std::path::Path) -> Option<Vec<String>> {
    let written = std::fs::read_to_string(dir.join(otterflo_hook::APP_PATH_NAME)).ok().map(|path| std::path::PathBuf::from(path.trim()));
    let beside = std::env::current_exe().ok().and_then(|exe| {
        let folder = exe.parent()?.to_path_buf();
        let names: &[&str] = if cfg!(windows) { &["Otterflo.exe", "otterflo-desktop.exe"] } else { &["otterflo-desktop", "../../bin/otterflo-desktop"] };
        names.iter().map(|name| folder.join(name)).find(|path| path.is_file())
    });
    let app = written.filter(|path| path.is_absolute() && path.is_file()).or(beside)?;
    Some(vec![app.display().to_string()])
}
