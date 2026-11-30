//! `otterflo-sync-demo`: mirrors one Otterflo workspace into a plain folder, both ways, with
//! file watching. Tries the sync engine without File Provider; the seed of the `otterflo` CLI.
//! See the crate's README, "The demo".

use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;

use otterflo_sync::{ApiCredentials, Engine, EngineConfig, Mirror};
use tokio::sync::watch;

const USAGE: &str = "\
Mirror an Otterflo workspace into a folder, both ways.

Usage: otterflo-sync-demo --workspace <id> [options] <folder>

Options:
  --workspace <id>   The workspace to mirror (required)
  --api <url>        The product API [default: http://api.otterflo.localhost:4300]
  --device <name>    This computer's name, for labels and conflict copies [default: Sync demo]
  --cache-mb <n>     The chunk cache's cap in megabytes [default: 2000]
  --once             One pass, then exit (otherwise keep watching until Ctrl-C)

Sign-in, from the environment:
  OTTERFLO_API_KEY        A workspace API key (ofk_...), or
  OTTERFLO_SESSION_TOKEN  A desktop session token

The engine's state and chunk cache go in <folder>/.otterflo-sync.
Set RUST_LOG=otterflo_sync=debug for more detail.";

struct Args {
    workspace: String,
    api: String,
    device: String,
    cache_mb: Option<u64>,
    once: bool,
    folder: PathBuf,
}

fn parse(mut args: impl Iterator<Item = String>) -> Result<Args, String> {
    let mut workspace = None;
    let mut api = "http://api.otterflo.localhost:4300".to_string();
    let mut device = "Sync demo".to_string();
    let mut cache_mb = None;
    let mut once = false;
    let mut folder = None;
    while let Some(arg) = args.next() {
        let mut value = |name: &str| args.next().ok_or(format!("{name} needs a value"));
        match arg.as_str() {
            "--workspace" => workspace = Some(value("--workspace")?),
            "--api" => api = value("--api")?,
            "--device" => device = value("--device")?,
            "--cache-mb" => {
                cache_mb = Some(
                    value("--cache-mb")?
                        .parse()
                        .map_err(|_| "--cache-mb is a number".to_string())?,
                )
            }
            "--once" => once = true,
            "-h" | "--help" => return Err(String::new()),
            other if other.starts_with('-') => return Err(format!("unknown option {other}")),
            other => {
                if folder.replace(PathBuf::from(other)).is_some() {
                    return Err("give one folder".into());
                }
            }
        }
    }
    Ok(Args {
        workspace: workspace.ok_or("--workspace is required")?,
        api,
        device,
        cache_mb,
        once,
        folder: folder.ok_or("give the folder to mirror into")?,
    })
}

#[tokio::main]
async fn main() -> ExitCode {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "otterflo_sync=info".into()),
        )
        .init();
    let args = match parse(std::env::args().skip(1)) {
        Ok(args) => args,
        Err(message) => {
            if !message.is_empty() {
                eprintln!("{message}\n");
            }
            eprintln!("{USAGE}");
            return ExitCode::from(2);
        }
    };
    let Some(secret) = ["OTTERFLO_API_KEY", "OTTERFLO_SESSION_TOKEN"]
        .iter()
        .find_map(|name| std::env::var(name).ok().filter(|v| !v.is_empty()))
    else {
        eprintln!("Set OTTERFLO_API_KEY or OTTERFLO_SESSION_TOKEN.\n\n{USAGE}");
        return ExitCode::from(2);
    };
    match mirror(args, &secret).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("otterflo-sync-demo: {err}");
            ExitCode::FAILURE
        }
    }
}

async fn mirror(args: Args, secret: &str) -> Result<(), otterflo_sync::SyncError> {
    let credentials = Arc::new(ApiCredentials::new(&args.api, &args.workspace, secret));
    let config = EngineConfig {
        workspace_id: args.workspace.clone(),
        state_dir: Mirror::state_dir_for(&args.folder)
            .to_string_lossy()
            .into_owned(),
        temp_dir: None,
        device_name: Some(args.device.clone()),
        cache_max_bytes: args.cache_mb.map(|mb| mb * 1_000_000),
        display_name: None,
    };
    let engine = Engine::open(config, credentials)?;
    let mirror = Arc::new(Mirror::new(engine, &args.folder)?);
    if args.once {
        let report = mirror.sync_once().await?;
        println!("{report:#?}");
        return Ok(());
    }
    println!(
        "Mirroring workspace {} into {} (Ctrl-C to stop)",
        args.workspace,
        args.folder.display()
    );
    let (stop, stopped) = watch::channel(false);
    tokio::spawn(async move {
        let _ = tokio::signal::ctrl_c().await;
        let _ = stop.send(true);
    });
    mirror.run(stopped).await
}
