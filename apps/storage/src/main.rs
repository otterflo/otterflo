//! `otterflo-storage [serve]` runs the service. `check` checks the object storage settings, and
//! `migrate` copies the chunks to another backend. The `dev-*` commands (debug builds only) mint
//! development tokens; `otterflo-storage help` lists them all.

use otterflo_storage::backend::StorageSettings;
use otterflo_storage::config::Config;
use otterflo_storage::{dev, migrate, probe, server};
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
    match args.first().map(String::as_str) {
        None | Some("serve") => serve(),
        Some("check") => {
            command_logs();
            runtime()?.block_on(check())
        }
        Some("migrate") => {
            command_logs();
            runtime()?.block_on(migrate(&args[1..]))
        }
        Some(other) => {
            anyhow::bail!("unknown command `{other}`; run with `help` for the commands")
        }
    }
}

fn serve() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(filter("info,otterflo_storage=debug"))
        .init();
    let config = Config::from_env()?;
    runtime()?.block_on(server::run(config))
}

/// Commands print their results on stdout and log only warnings, on stderr.
fn command_logs() {
    tracing_subscriber::fmt()
        .with_env_filter(filter("warn"))
        .with_writer(std::io::stderr)
        .init();
}

fn filter(default: &str) -> EnvFilter {
    EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new(default))
}

fn runtime() -> anyhow::Result<tokio::runtime::Runtime> {
    Ok(tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()?)
}

/// `otterflo-storage check`: the start-up storage check, on its own.
async fn check() -> anyhow::Result<()> {
    let settings = StorageSettings::from_env()?;
    println!("Checking {}…", settings.describe());
    probe::check_settings(&settings).await?;
    println!("Storage check passed: writes, reads, range reads and deletes work.");
    if let Some(note) = probe::reminder(&settings) {
        println!("{note}");
    }
    Ok(())
}

/// `otterflo-storage migrate --to <settings>`: copies every chunk to another backend.
async fn migrate(args: &[String]) -> anyhow::Result<()> {
    let (to, options) = migrate::parse_args(args)?;
    let from = StorageSettings::from_env()?;
    println!(
        "Copying chunks from {} to {}…",
        from.describe(),
        to.describe()
    );
    let copied = if options.dry_run { "to copy" } else { "copied" };
    let report = migrate::run(&from, &to, &options, |report| {
        eprintln!(
            "… {} chunks so far: {} {copied} ({}), {} already there, {} failed",
            report.chunks,
            report.copied,
            migrate::bytes(report.copied_bytes),
            report.skipped,
            report.failed
        )
    })
    .await?;
    println!("{}", report.summary(&to, &options));
    if !report.ok() {
        anyhow::bail!("the migration isn't complete: keep the current storage settings for now");
    }
    if !options.dry_run {
        println!(
            "Every chunk is in {}. Stop the service, run this again to copy what changed \
             meanwhile, then switch the service to the new settings.",
            to.describe()
        );
    }
    Ok(())
}
