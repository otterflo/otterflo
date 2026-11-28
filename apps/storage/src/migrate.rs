//! `otterflo-storage migrate --to <settings>` (`contracts/object-storage.md`, "Moving to another
//! backend"): copies every chunk from the current storage to another.
//!
//! Chunks are content-addressed and never change, so a copy is safe to stop and run again: a
//! chunk the target already has, at the same size, is skipped. Each chunk is checked against its
//! hash as it is read from the current storage, and a sample is read back from the target and
//! checked again at the end.
//!
//! Either side may be encrypted (`STORAGE_ENCRYPTION`): an encrypted source is decrypted as it
//! is read, an encrypted target encrypts as it is written, and sizes and hashes are always the
//! plaintext's. An encrypted source's chunk names are HMACs, so its chunks are listed from the
//! storage schema instead of the store.

use std::collections::HashMap;
use std::path::PathBuf;

use anyhow::{Context, bail};
use futures::StreamExt;
use futures::stream::BoxStream;
use object_store::path::Path;
use object_store::{ObjectStoreExt, PutPayload};
use otterflo_chunk::Hash;
use sqlx::PgPool;
use uuid::Uuid;

use crate::backend::{self, AWS_VARIABLES, VARIABLES};
use crate::objects::{Objects, chunk_path};
use crate::probe::{self, Step};
use crate::store::{self, Purpose, Storage};

/// Failures kept for the report; the rest are only counted.
const FAILURES_SHOWN: usize = 20;

/// How often progress is reported, in objects.
const PROGRESS_EVERY: u64 = 1000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Options {
    /// Chunks copied at once.
    pub jobs: usize,
    /// Chunks read back from the target and checked by hash at the end.
    pub sample: usize,
    /// List and compare only: nothing is copied.
    pub dry_run: bool,
    /// Only these workspaces' chunks. Empty: every workspace's.
    pub workspaces: Vec<Uuid>,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            jobs: 16,
            sample: 100,
            dry_run: false,
            workspaces: Vec::new(),
        }
    }
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Report {
    /// Chunks in the current storage.
    pub chunks: u64,
    /// Copied (with `dry_run`: would be copied).
    pub copied: u64,
    pub copied_bytes: u64,
    /// Already in the target, at the same size.
    pub skipped: u64,
    pub skipped_bytes: u64,
    /// Objects under `ws/` that aren't chunks, left alone.
    pub other: u64,
    pub failed: u64,
    /// The first [`FAILURES_SHOWN`] failures: the chunk, then why.
    pub failures: Vec<String>,
    /// Sampled chunks read back from the target whose hash matched.
    pub verified: u64,
    /// Sampled chunks whose hash didn't match, or that couldn't be read back.
    pub mismatched: Vec<String>,
}

impl Report {
    /// Every chunk is in the target, and the sample matched.
    pub fn ok(&self) -> bool {
        self.failed == 0 && self.mismatched.is_empty()
    }

    /// The report, for people.
    pub fn summary(&self, to: &Storage, options: &Options) -> String {
        let mut lines = Vec::new();
        let copied = if options.dry_run {
            "Would copy"
        } else {
            "Copied"
        };
        lines.push(format!(
            "{copied} {} of {} chunks ({}) to {}.",
            self.copied,
            self.chunks,
            bytes(self.copied_bytes),
            to.describe()
        ));
        lines.push(format!(
            "Skipped {} already there ({}).",
            self.skipped,
            bytes(self.skipped_bytes)
        ));
        if self.other > 0 {
            lines.push(format!(
                "Left alone {} under ws/ that aren't chunks.",
                count(self.other, "object")
            ));
        }
        if self.failed > 0 {
            lines.push(format!(
                "{} failed; run the same command again to retry:",
                count(self.failed, "chunk")
            ));
            lines.extend(self.failures.iter().map(|failure| format!("  {failure}")));
            if self.failed as usize > self.failures.len() {
                lines.push(format!(
                    "  … and {} more",
                    self.failed as usize - self.failures.len()
                ));
            }
        }
        if options.dry_run {
            lines.push("Dry run: nothing was copied or read back.".into());
        } else if self.verified > 0 || !self.mismatched.is_empty() {
            lines.push(format!(
                "Read back {} chunks from the target and checked them by hash: {} match.",
                self.verified + self.mismatched.len() as u64,
                self.verified
            ));
            lines.extend(
                self.mismatched
                    .iter()
                    .map(|mismatch| format!("  MISMATCH {mismatch}")),
            );
        }
        lines.join("\n")
    }
}

/// `1 chunk`, `2 chunks`.
fn count(n: u64, thing: &str) -> String {
    if n == 1 {
        format!("1 {thing}")
    } else {
        format!("{n} {thing}s")
    }
}

/// `1.5 GiB`.
pub fn bytes(n: u64) -> String {
    const UNITS: [&str; 5] = ["bytes", "KiB", "MiB", "GiB", "TiB"];
    let mut value = n as f64;
    let mut unit = 0;
    while value >= 1024.0 && unit < UNITS.len() - 1 {
        value /= 1024.0;
        unit += 1;
    }
    if unit == 0 {
        format!("{n} bytes")
    } else {
        format!("{value:.1} {}", UNITS[unit])
    }
}

/// `--to` values: a file of settings (dotenv format), or one `KEY=VALUE`.
#[derive(Debug, Clone, PartialEq, Eq)]
enum To {
    File(PathBuf),
    Setting(String, String),
}

/// The target's settings and the options, from the arguments after `migrate`.
pub fn parse_args(args: &[String]) -> anyhow::Result<(Storage, Options)> {
    let mut to = Vec::new();
    let mut options = Options::default();
    let mut iter = args.iter();
    while let Some(flag) = iter.next() {
        let mut value = || {
            iter.next()
                .cloned()
                .with_context(|| format!("{flag} needs a value (otterflo-storage help)"))
        };
        match flag.as_str() {
            "--to" => to.push(to_value(&value()?)),
            "--jobs" => {
                options.jobs = value()?
                    .parse()
                    .ok()
                    .filter(|jobs| (1..=256).contains(jobs))
                    .context("--jobs is a whole number from 1 to 256")?
            }
            "--sample" => {
                options.sample = value()?
                    .parse()
                    .context("--sample is a whole number of chunks (0 checks none)")?
            }
            "--dry-run" => options.dry_run = true,
            "--workspace" => options.workspaces.push(
                value()?
                    .parse()
                    .context("--workspace is a workspace ID (a UUID)")?,
            ),
            other => bail!("unknown option `{other}` for migrate (otterflo-storage help)"),
        }
    }
    if to.is_empty() {
        bail!(
            "migrate needs --to: a file with the target's storage settings, or KEY=VALUE settings \
             (otterflo-storage help)"
        );
    }
    Ok((target_settings(&to)?, options))
}

fn to_value(value: &str) -> To {
    match value.split_once('=') {
        Some((key, setting))
            if !key.is_empty()
                && key
                    .chars()
                    .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_') =>
        {
            To::Setting(key.to_string(), setting.to_string())
        }
        _ => To::File(PathBuf::from(value)),
    }
}

/// The storage settings in a file (the `.env` format), as `--to <file>` reads them.
pub fn settings_file(path: impl Into<PathBuf>) -> anyhow::Result<Storage> {
    target_settings(&[To::File(path.into())])
}

/// The target's settings: only what `--to` says, never this process's environment. Files are
/// read in order, then `KEY=VALUE` values win.
fn target_settings(to: &[To]) -> anyhow::Result<Storage> {
    let known = |key: &str| {
        VARIABLES.contains(&key)
            || crate::encryption::VARIABLES.contains(&key)
            || AWS_VARIABLES.contains(&key)
            || key == "AWS_REGION"
            || key == "AWS_DEFAULT_REGION"
    };
    let mut vars = HashMap::new();
    for entry in to.iter().filter(|entry| matches!(entry, To::File(_))) {
        let To::File(path) = entry else { continue };
        let lines = dotenvy::from_path_iter(path)
            .with_context(|| format!("can't read the settings file {}", path.display()))?;
        for line in lines {
            let (key, value) =
                line.with_context(|| format!("can't read the settings file {}", path.display()))?;
            vars.insert(key, value);
        }
    }
    for entry in to {
        if let To::Setting(key, value) = entry {
            if !known(key) {
                bail!(
                    "--to {key}=…: {key} isn't a storage setting ({})",
                    backend::DOCS
                );
            }
            vars.insert(key.clone(), value.clone());
        }
    }
    Storage::from_lookup(|name| vars.get(name).cloned())
        .context("the --to settings aren't complete")
}

/// The chunk's hash when `path` is a chunk's (`ws/<workspaceId>/chunks/<hash[0..2]>/<hash>`).
pub fn chunk_hash(path: &Path) -> Option<Hash> {
    crate::objects::parse_chunk_path(path).map(|(_, hash)| hash)
}

enum Outcome {
    Other,
    Skipped(u64, Path, Hash),
    Copied(u64, Path, Hash),
    Failed(String),
}

/// What a listing of the source gives: a chunk with its plaintext size, or another object.
enum Listed {
    Chunk { path: Path, hash: Hash, size: u64 },
    Other,
}

/// Every chunk the storage schema records (for `workspaces`, or all), a page at a time, so no
/// statement runs long.
pub fn recorded_chunks<'a>(
    pool: &'a PgPool,
    workspaces: &'a [Uuid],
) -> BoxStream<'a, sqlx::Result<(Uuid, Hash, u64)>> {
    const PAGE: i64 = 1000;
    futures::stream::unfold(
        (None::<(Uuid, Hash)>, false),
        move |(after, done)| async move {
            if done {
                return None;
            }
            let page = async {
                let mut conn = pool.acquire().await?;
                crate::db::chunk_page(&mut conn, workspaces, after.as_ref(), PAGE).await
            }
            .await;
            match page {
                Ok(rows) => {
                    let last = rows.last().map(|(workspace, hash, _)| (*workspace, *hash));
                    let done = (rows.len() as i64) < PAGE;
                    let rows: Vec<sqlx::Result<_>> = rows.into_iter().map(Ok).collect();
                    Some((futures::stream::iter(rows), (last.or(after), done)))
                }
                Err(err) => Some((futures::stream::iter(vec![Err(err)]), (after, true))),
            }
        },
    )
    .flatten()
    .boxed()
}

/// Copies every chunk in `from` to `to`, after checking `to` the way the service checks its
/// storage on start. `db` is the storage schema's database, needed when `from` is encrypted.
/// `progress` is called every [`PROGRESS_EVERY`] objects.
pub async fn run(
    from: &Storage,
    to: &Storage,
    options: &Options,
    db: Option<&PgPool>,
    progress: impl Fn(&Report),
) -> anyhow::Result<Report> {
    if from.place() == to.place() {
        bail!(
            "the target is where the chunks already are ({}): --to names another place",
            to.describe()
        );
    }
    let target = store::open(to, Purpose::Target).await?.objects;
    let source = store::open(from, Purpose::Source).await?.objects;

    let mut report = Report::default();
    let mut sample = Sample::new(options.sample);
    let listing: BoxStream<'_, Result<Listed, String>> = if from.encryption.is_on() {
        let pool = db.context(
            "the current storage is encrypted, so migrate lists its chunks from the storage \
             schema: set DATABASE_URL",
        )?;
        recorded_chunks(pool, &options.workspaces)
            .map(|row| {
                row.map(|(workspace, hash, size)| Listed::Chunk {
                    path: chunk_path(workspace, &hash),
                    hash,
                    size,
                })
                .map_err(|err| format!("can't list the chunks in the storage schema: {err}"))
            })
            .boxed()
    } else {
        let prefixes: Vec<Path> = if options.workspaces.is_empty() {
            vec![Path::from("ws")]
        } else {
            options
                .workspaces
                .iter()
                .map(|workspace| Path::from(format!("ws/{workspace}")))
                .collect()
        };
        let source = source.clone();
        futures::stream::iter(prefixes)
            .flat_map(move |prefix| source.list(Some(&prefix)))
            .map(|meta| match meta {
                Ok(meta) => Ok(match chunk_hash(&meta.location) {
                    Some(hash) => Listed::Chunk {
                        path: meta.location,
                        hash,
                        size: meta.size,
                    },
                    None => Listed::Other,
                }),
                Err(err) => Err(format!(
                    "can't list the chunks in {}: {}",
                    from.describe(),
                    probe::explain(&from.backend, Step::List, &err)
                )),
            })
            .boxed()
    };
    let mut outcomes = listing
        .map(|listed| {
            let source = source.clone();
            let target = target.clone();
            async move {
                match listed? {
                    Listed::Other => Ok(Outcome::Other),
                    Listed::Chunk { path, hash, size } => {
                        Ok(copy_one(&source, &target, path, hash, size, options.dry_run).await)
                    }
                }
            }
        })
        .buffer_unordered(options.jobs);
    let mut seen = 0u64;
    while let Some(outcome) = outcomes.next().await {
        let outcome = outcome.map_err(|why: String| anyhow::anyhow!(why))?;
        match outcome {
            Outcome::Other => report.other += 1,
            Outcome::Skipped(size, path, hash) => {
                report.chunks += 1;
                report.skipped += 1;
                report.skipped_bytes += size;
                sample.offer((path, hash));
            }
            Outcome::Copied(size, path, hash) => {
                report.chunks += 1;
                report.copied += 1;
                report.copied_bytes += size;
                sample.offer((path, hash));
            }
            Outcome::Failed(why) => {
                report.chunks += 1;
                report.failed += 1;
                if report.failures.len() < FAILURES_SHOWN {
                    report.failures.push(why);
                }
            }
        }
        seen += 1;
        if seen.is_multiple_of(PROGRESS_EVERY) {
            progress(&report);
        }
    }
    drop(outcomes);

    if !options.dry_run {
        let mut checks = futures::stream::iter(sample.take())
            .map(|(path, hash)| {
                let target = target.clone();
                async move {
                    let read = async { target.get(&path).await?.bytes().await }.await;
                    match read {
                        Ok(data) if Hash::of(&data) == hash => Ok(()),
                        Ok(_) => Err(format!(
                            "{path}: its bytes in the target don't match its hash"
                        )),
                        Err(err) => {
                            Err(format!("{path}: can't read it back from the target: {err}"))
                        }
                    }
                }
            })
            .buffer_unordered(options.jobs);
        while let Some(check) = checks.next().await {
            match check {
                Ok(()) => report.verified += 1,
                Err(why) => report.mismatched.push(why),
            }
        }
    }
    Ok(report)
}

/// Copies one chunk of `size` plaintext bytes, unless the target has it at that size.
async fn copy_one(
    source: &Objects,
    target: &Objects,
    path: Path,
    hash: Hash,
    size: u64,
    dry_run: bool,
) -> Outcome {
    match target.head(&path).await {
        Ok(there) if there.size == size => return Outcome::Skipped(size, path, hash),
        // A different size can only be a damaged copy: write it again.
        Ok(_) | Err(object_store::Error::NotFound { .. }) => {}
        Err(err) if crate::encryption::store::sealing_error(&err).is_some() => {}
        Err(err) => return Outcome::Failed(format!("{path}: checking the target: {err}")),
    }
    if dry_run {
        return Outcome::Copied(size, path, hash);
    }
    let data = match async { source.get(&path).await?.bytes().await }.await {
        Ok(data) => data,
        Err(err) => return Outcome::Failed(format!("{path}: reading it: {err}")),
    };
    if Hash::of(&data) != hash {
        return Outcome::Failed(format!(
            "{path}: its bytes in the current storage don't match its hash, so it was left out"
        ));
    }
    let size = data.len() as u64;
    match target.put(&path, PutPayload::from(data)).await {
        Ok(_) => Outcome::Copied(size, path, hash),
        Err(err) => Outcome::Failed(format!("{path}: writing it to the target: {err}")),
    }
}

/// A uniform random sample of what it is offered (reservoir sampling).
struct Sample<T> {
    keep: usize,
    seen: u64,
    items: Vec<T>,
    state: u64,
}

impl<T> Sample<T> {
    fn new(keep: usize) -> Self {
        Self {
            keep,
            seen: 0,
            items: Vec::with_capacity(keep.min(10_000)),
            state: (Uuid::new_v4().as_u128() as u64) | 1,
        }
    }

    fn offer(&mut self, item: T) {
        self.seen += 1;
        if self.items.len() < self.keep {
            self.items.push(item);
            return;
        }
        let at = self.next() % self.seen;
        if (at as usize) < self.keep {
            self.items[at as usize] = item;
        }
    }

    /// xorshift64: plenty for picking a sample.
    fn next(&mut self) -> u64 {
        self.state ^= self.state << 13;
        self.state ^= self.state >> 7;
        self.state ^= self.state << 17;
        self.state
    }

    fn take(self) -> Vec<T> {
        self.items
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|arg| arg.to_string()).collect()
    }

    #[test]
    fn knows_chunk_paths() {
        let workspace = Uuid::new_v4();
        let hash = Hash::of(b"chunk");
        let path = crate::objects::chunk_path(workspace, &hash);
        assert_eq!(chunk_hash(&path), Some(hash));
        let hex = hash.to_hex();
        for other in [
            format!("ws/{workspace}/chunks/zz/{hex}"),
            format!("ws/{workspace}/chunks/{}/{}", &hex[..2], &hex[..10]),
            format!("ws/not-a-uuid/chunks/{}/{hex}", &hex[..2]),
            format!("ws/{workspace}/other/{}/{hex}", &hex[..2]),
            format!("{}/x", probe::PREFIX),
        ] {
            assert_eq!(chunk_hash(&Path::from(other.as_str())), None, "{other}");
        }
    }

    #[test]
    fn takes_settings_inline_or_from_a_file() {
        let (to, options) = parse_args(&args(&[
            "--to",
            "STORAGE_BACKEND=local",
            "--to",
            "STORAGE_LOCAL_DIR=/srv/objects",
            "--jobs",
            "4",
            "--sample",
            "0",
            "--dry-run",
        ]))
        .unwrap();
        assert_eq!(
            to,
            Storage::plain(crate::backend::StorageSettings::Local {
                dir: "/srv/objects".into()
            })
        );
        assert_eq!(
            options,
            Options {
                jobs: 4,
                sample: 0,
                dry_run: true,
                workspaces: Vec::new(),
            }
        );

        let file = std::env::temp_dir().join(format!("otterflo-migrate-{}.env", Uuid::new_v4()));
        std::fs::write(
            &file,
            "# The target\nSTORAGE_BACKEND=b2\nS3_REGION=us-west-004\nS3_BUCKET=acme-files\n\
             S3_ACCESS_KEY_ID=key-id\nS3_SECRET_ACCESS_KEY='key secret'\nDATABASE_URL=ignored\n",
        )
        .unwrap();
        let workspace = Uuid::new_v4();
        let (to, options) = parse_args(&args(&[
            "--to",
            file.to_str().unwrap(),
            "--to",
            "S3_BUCKET=acme-archive",
            "--workspace",
            &workspace.to_string(),
        ]))
        .unwrap();
        std::fs::remove_file(&file).unwrap();
        assert_eq!(options.workspaces, vec![workspace]);
        let crate::backend::StorageSettings::Bucket(bucket) = to.backend else {
            panic!("not a bucket");
        };
        assert_eq!(
            bucket.bucket, "acme-archive",
            "KEY=VALUE wins over the file"
        );
        assert_eq!(
            bucket.endpoint.as_deref(),
            Some("https://s3.us-west-004.backblazeb2.com")
        );
    }

    #[test]
    fn the_target_has_its_own_encryption_settings() {
        let (to, _) = parse_args(&args(&[
            "--to",
            "STORAGE_BACKEND=local",
            "--to",
            "STORAGE_LOCAL_DIR=/srv/objects",
            "--to",
            "STORAGE_ENCRYPTION=on",
            "--to",
            "STORAGE_ENCRYPTION_KEY_FILE=/srv/target-key",
        ]))
        .unwrap();
        assert_eq!(to.encryption.key_file(), Some("/srv/target-key".as_ref()));
        let (cloud, _) = parse_args(&args(&[
            "--to",
            "STORAGE_BACKEND=otterflo-cloud",
            "--to",
            "SERVICE_TOKEN=token",
        ]))
        .unwrap();
        assert_eq!(
            cloud.encryption.key_file(),
            Some(crate::encryption::DEFAULT_KEY_FILE.as_ref()),
            "on by default with otterflo-cloud"
        );
    }

    #[test]
    fn explains_bad_arguments() {
        let message = |list: &[&str]| format!("{:#}", parse_args(&args(list)).unwrap_err());
        assert!(message(&[]).contains("needs --to"));
        assert!(message(&["--to"]).contains("--to needs a value"));
        assert!(message(&["--to", "DATABASE_URL=x"]).contains("isn't a storage setting"));
        assert!(message(&["--to", "/no/such/file.env"]).contains("can't read the settings file"));
        assert!(message(&["--to", "STORAGE_BACKEND=r2"]).contains("R2_ACCOUNT_ID"));
        assert!(message(&["--to", "STORAGE_BACKEND=local", "--jobs", "0"]).contains("--jobs"));
        assert!(message(&["--to", "STORAGE_BACKEND=local", "--fast"]).contains("unknown option"));
        assert!(
            message(&["--to", "STORAGE_BACKEND=local", "--workspace", "acme"]).contains("UUID")
        );
    }

    #[test]
    fn samples_evenly() {
        let mut sample = Sample::new(10);
        for i in 0..5 {
            sample.offer(i);
        }
        assert_eq!(sample.take(), vec![0, 1, 2, 3, 4]);
        let mut sample = Sample::new(100);
        for i in 0..10_000 {
            sample.offer(i);
        }
        let items = sample.take();
        assert_eq!(items.len(), 100);
        // Uniform: some of the sample comes from the second half.
        assert!(items.iter().any(|&i| i >= 5_000));
    }

    #[test]
    fn sizes_read_well() {
        assert_eq!(bytes(512), "512 bytes");
        assert_eq!(bytes(1536), "1.5 KiB");
        assert_eq!(bytes(5 * 1024 * 1024 * 1024), "5.0 GiB");
    }
}
