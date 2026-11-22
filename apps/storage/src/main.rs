//! `otterflo-storage [serve]` runs the service. The `dev-*` commands (debug builds only) mint
//! development tokens; `otterflo-storage help` lists them.

use otterflo_storage::config::Config;
use otterflo_storage::{dev, server};
use tracing_subscriber::EnvFilter;

fn main() -> anyhow::Result<()> {
    // Debug builds read the `.env` next to Cargo.toml; variables already set win.
    // Release builds take their configuration from the environment only.
    if cfg!(debug_assertions) {
        let _ = dotenvy::from_path(dev::ENV_FILE);
    }
    let args: Vec<String> = std::env::args().skip(1).collect();
    if dev::run_command(&args)? {
        return Ok(());
    }
    if let Some(other) = args.first().filter(|a| a.as_str() != "serve") {
        anyhow::bail!("unknown command `{other}`; run with `help` for the commands");
    }
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("info,otterflo_storage=debug")),
        )
        .init();
    let config = Config::from_env()?;
    tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()?
        .block_on(server::run(config))
}
