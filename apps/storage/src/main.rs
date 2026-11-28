//! `otterflo-storage [serve]` runs the service. `check` checks the object storage settings,
//! `migrate` copies the chunks to another backend, and `key` and `rekey` manage the storage key
//! (`contracts/object-storage.md`, "Encryption"). The `dev-*` commands (debug builds only) mint
//! development tokens; `otterflo-storage help` lists them all.

use std::path::PathBuf;

use anyhow::{Context, bail};
use object_store::ObjectStoreExt;
use otterflo_storage::config::Config;
use otterflo_storage::encryption::keys::{self, StorageKey};
use otterflo_storage::encryption::{self, DEFAULT_KEY_FILE};
use otterflo_storage::store::{self, Purpose, Storage};
use otterflo_storage::{db, dev, migrate, probe, rekey, server};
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
        Some("key") => {
            command_logs();
            runtime()?.block_on(key(&args[1..]))
        }
        Some("rekey") => {
            command_logs();
            runtime()?.block_on(rekey(&args[1..]))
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

/// The storage schema's database (`DATABASE_URL`), for the commands that list recorded chunks.
async fn database(why: &str) -> anyhow::Result<sqlx::PgPool> {
    let url = std::env::var("DATABASE_URL")
        .ok()
        .filter(|url| !url.trim().is_empty())
        .with_context(|| format!("DATABASE_URL is not set: {why}"))?;
    Ok(db::connect(db::connect_options(&url)?, 4).await?)
}

/// `otterflo-storage check`: the start-up storage check, on its own.
async fn check() -> anyhow::Result<()> {
    let storage = Storage::from_env()?;
    println!("Checking {}…", storage.describe());
    let opened = store::open(&storage, Purpose::Check).await?;
    for note in &opened.notes {
        println!("{note}");
    }
    if storage.encryption.is_on() {
        println!(
            "Storage check passed: the storage key opens what is stored, and writes, reads, range \
             reads and deletes work."
        );
    } else {
        println!("Storage check passed: writes, reads, range reads and deletes work.");
    }
    if let Some(note) = probe::reminder(&storage.backend) {
        println!("{note}");
    }
    Ok(())
}

/// `otterflo-storage migrate --to <settings>`: copies every chunk to another backend.
async fn migrate(args: &[String]) -> anyhow::Result<()> {
    let (to, options) = migrate::parse_args(args)?;
    let from = Storage::from_env()?;
    let db = if from.encryption.is_on() {
        Some(
            database(
                "the current storage is encrypted, so migrate lists its chunks from the storage \
                 schema",
            )
            .await?,
        )
    } else {
        None
    };
    println!(
        "Copying chunks from {} to {}…",
        from.describe(),
        to.describe()
    );
    let copied = if options.dry_run { "to copy" } else { "copied" };
    let report = migrate::run(&from, &to, &options, db.as_ref(), |report| {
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

/// `STORAGE_ENCRYPTION_KEY_FILE`, or its default, whatever `STORAGE_ENCRYPTION` says.
fn key_file() -> PathBuf {
    std::env::var("STORAGE_ENCRYPTION_KEY_FILE")
        .ok()
        .map(|path| path.trim().to_string())
        .filter(|path| !path.is_empty())
        .unwrap_or_else(|| DEFAULT_KEY_FILE.into())
        .into()
}

/// The service's settings, which must have encryption on.
fn encrypted_settings(command: &str) -> anyhow::Result<Storage> {
    let storage = Storage::from_env()?;
    if !storage.encryption.is_on() {
        bail!(
            "{command} works on encrypted storage, and STORAGE_ENCRYPTION is off for these \
             settings ({})",
            storage.describe()
        );
    }
    Ok(storage)
}

/// `otterflo-storage key create | export | rotate | drop <version>`.
async fn key(args: &[String]) -> anyhow::Result<()> {
    let path = key_file();
    match args.first().map(String::as_str) {
        Some("create") => {
            keys::create(&path, &StorageKey::generate()?)?;
            println!(
                "Made the storage key at {} (version 1, readable only by this user). Back it up \
                 outside this server now: `otterflo-storage key export` prints it.",
                path.display()
            );
        }
        Some("export") => {
            keys::load(&path)?;
            let text = std::fs::read_to_string(&path)
                .with_context(|| format!("can't read {}", path.display()))?;
            print!("{text}");
            eprintln!(
                "That is the storage key in {}. Keep it in a password manager or an offline copy, \
                 never in a repository, a ticket or a chat. Without it, nobody can read the files \
                 in storage.",
                path.display()
            );
        }
        Some("rotate") => {
            let mut key = keys::load(&path)?;
            let old = key.current();
            let new = key.rotate()?;
            keys::replace(&path, &key)?;
            println!(
                "Added version {new} to {}: new chunks use it. The storage service reads the file \
                 again within 10 seconds (or restart it).\n\
                 Then rewrite the older chunks: `otterflo-storage rekey --from {old}`, and drop the \
                 old version: `otterflo-storage key drop {old}`.\n\
                 Back the file up again: `otterflo-storage key export`.",
                path.display()
            );
        }
        Some("drop") => {
            let version: u32 = args
                .get(1)
                .context("key drop needs the version to drop: `otterflo-storage key drop 1`")?
                .parse()
                .context("the version is a whole number from 1")?;
            drop_version(version).await?;
        }
        _ => bail!(
            "key needs one of: create, export, rotate, drop <version> (otterflo-storage help)"
        ),
    }
    Ok(())
}

/// `otterflo-storage key drop <version>`: only when no chunk uses it.
async fn drop_version(version: u32) -> anyhow::Result<()> {
    let storage = encrypted_settings("key drop")?;
    let path = storage
        .encryption
        .key_file()
        .expect("encryption is on")
        .to_path_buf();
    let mut key = keys::load(&path)?;
    // Refuses an unknown or current version before touching anything.
    key.clone().drop_version(version)?;
    let pool = database("key drop reads every recorded chunk's header first").await?;
    let opened = store::open(&storage, Purpose::Source).await?;
    let encrypted = opened.encrypted.as_ref().expect("encryption is on");
    println!(
        "Reading every chunk's header in {} to check none uses version {version}…",
        storage.describe()
    );
    let report = rekey::uses(&pool, encrypted, version, 16).await?;
    if !report.ok() {
        for failure in &report.failures {
            eprintln!("  {failure}");
        }
        bail!(
            "{} chunk headers couldn't be read, so version {version} stays: run this again",
            report.failed
        );
    }
    if report.of_version > 0 {
        bail!(
            "{} of {} chunks still use version {version}: run `otterflo-storage rekey --from \
             {version}` first",
            report.of_version,
            report.chunks
        );
    }
    match opened
        .raw
        .delete(&encryption::key_check_path(version))
        .await
    {
        Ok(()) | Err(object_store::Error::NotFound { .. }) => {}
        Err(err) => return Err(err.into()),
    }
    key.drop_version(version)?;
    keys::replace(&path, &key)?;
    println!(
        "No chunk of {} uses version {version}: dropped it from {}. Back the file up again: \
         `otterflo-storage key export`, and delete older copies that still hold version {version}.",
        report.chunks,
        path.display()
    );
    Ok(())
}

/// `otterflo-storage rekey --from <version>`: rewrites that version's chunks with the current one.
async fn rekey(args: &[String]) -> anyhow::Result<()> {
    let options = rekey::parse_args(args)?;
    let storage = encrypted_settings("rekey")?;
    let pool = database("rekey lists the chunks from the storage schema").await?;
    let opened = store::open(&storage, Purpose::Source).await?;
    let encrypted = opened.encrypted.as_ref().expect("encryption is on");
    let current = encrypted.key().current();
    println!(
        "Rewriting the chunks of {} sealed with version {} with version {current}…",
        storage.describe(),
        options.from
    );
    let report = rekey::rekey(&pool, encrypted, &options, |report| {
        eprintln!(
            "… {} chunks read, {} of version {}, {} rewritten, {} failed",
            report.chunks, report.of_version, options.from, report.rewritten, report.failed
        )
    })
    .await?;
    if options.dry_run {
        println!(
            "Dry run: {} of {} chunks are sealed with version {}; nothing was rewritten.",
            report.of_version, report.chunks, options.from
        );
    } else {
        println!(
            "Rewrote {} of {} chunks with version {current} (they were sealed with version {}).",
            report.rewritten, report.chunks, options.from
        );
    }
    if report.missing > 0 {
        println!(
            "{} recorded chunks weren't in the store (deleted meanwhile by the sweep?).",
            report.missing
        );
    }
    for failure in &report.failures {
        println!("  FAILED {failure}");
    }
    if !report.ok() {
        bail!(
            "{} chunks couldn't be rewritten: run the same command again",
            report.failed
        );
    }
    if !options.dry_run {
        println!(
            "Next, `otterflo-storage key drop {}` removes version {} from the key file (it checks \
             again that no chunk uses it).",
            options.from, options.from
        );
    }
    Ok(())
}
