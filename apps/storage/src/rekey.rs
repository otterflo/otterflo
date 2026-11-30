//! `otterflo-storage rekey --from <version>`, and the scan `otterflo-storage key drop` runs
//! (`contracts/object-storage.md`, "Commands"). Both page through the chunks the storage schema
//! records and read each one's 16-byte header; `rekey` rewrites those sealed with the old version
//! with the current one: the same name and plaintext, new ciphertext.

use anyhow::{Context, bail};
use futures::StreamExt;
use object_store::{ObjectStoreExt, PutPayload};
use otterflo_chunk::Hash;
use sqlx::PgPool;

use crate::encryption::store::EncryptedStore;
use crate::migrate::recorded_chunks;
use crate::objects::chunk_path;

/// Failures kept for the report; the rest are only counted.
const FAILURES_SHOWN: usize = 20;

/// How often progress is reported, in chunks.
const PROGRESS_EVERY: u64 = 1000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Options {
    /// The version whose chunks are rewritten.
    pub from: u32,
    /// Chunks at once.
    pub jobs: usize,
    /// Count only: rewrite nothing.
    pub dry_run: bool,
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Report {
    /// Chunks the storage schema records.
    pub chunks: u64,
    /// Chunks sealed with the version.
    pub of_version: u64,
    /// Rewritten with the current version.
    pub rewritten: u64,
    /// Recorded, but not in the store (deleted by a sweep meanwhile).
    pub missing: u64,
    pub failed: u64,
    /// The first [`FAILURES_SHOWN`] failures: the chunk, then why.
    pub failures: Vec<String>,
}

impl Report {
    pub fn ok(&self) -> bool {
        self.failed == 0
    }

    fn fail(&mut self, why: String) {
        self.failed += 1;
        if self.failures.len() < FAILURES_SHOWN {
            self.failures.push(why);
        }
    }
}

/// `--from <version> [--jobs <n>] [--dry-run]`.
pub fn parse_args(args: &[String]) -> anyhow::Result<Options> {
    let mut from = None;
    let mut options = Options {
        from: 0,
        jobs: 16,
        dry_run: false,
    };
    let mut iter = args.iter();
    while let Some(flag) = iter.next() {
        let mut value = || {
            iter.next()
                .cloned()
                .with_context(|| format!("{flag} needs a value (otterflo-storage help)"))
        };
        match flag.as_str() {
            "--from" => {
                from = Some(
                    value()?
                        .parse()
                        .context("--from is a storage key version: a whole number from 1")?,
                )
            }
            "--jobs" => {
                options.jobs = value()?
                    .parse()
                    .ok()
                    .filter(|jobs| (1..=256).contains(jobs))
                    .context("--jobs is a whole number from 1 to 256")?
            }
            "--dry-run" => options.dry_run = true,
            other => bail!("unknown option `{other}` for rekey (otterflo-storage help)"),
        }
    }
    options.from = from.context(
        "rekey needs --from <version>: the storage key version whose chunks are rewritten",
    )?;
    Ok(options)
}

enum Seen {
    Other,
    OfVersion,
    Rewritten,
    Missing,
    Failed(String),
}

/// Reads every recorded chunk's header in `store`. With `rewrite`, rewrites those sealed with
/// `version` with the current one.
async fn scan(
    pool: &PgPool,
    store: &EncryptedStore,
    version: u32,
    jobs: usize,
    rewrite: bool,
    progress: impl Fn(&Report),
) -> anyhow::Result<Report> {
    let mut report = Report::default();
    let mut seen = recorded_chunks(pool, &[])
        .map(|row| async move {
            let (workspace, hash, _) = row?;
            let path = chunk_path(workspace, &hash);
            Ok::<_, sqlx::Error>(match store.stored_version(&path).await {
                Ok(found) if found != version => Seen::Other,
                Ok(_) if !rewrite => Seen::OfVersion,
                Ok(_) => match rewrite_one(store, &path, &hash).await {
                    Ok(()) => Seen::Rewritten,
                    Err(why) => Seen::Failed(format!("{path}: {why}")),
                },
                Err(object_store::Error::NotFound { .. }) => Seen::Missing,
                Err(err) => Seen::Failed(format!("{path}: reading its header: {err}")),
            })
        })
        .buffer_unordered(jobs);
    while let Some(next) = seen.next().await {
        let next = next.context("can't list the chunks in the storage schema")?;
        report.chunks += 1;
        match next {
            Seen::Other => {}
            Seen::OfVersion => report.of_version += 1,
            Seen::Rewritten => {
                report.of_version += 1;
                report.rewritten += 1;
            }
            Seen::Missing => report.missing += 1,
            Seen::Failed(why) => report.fail(why),
        }
        if report.chunks.is_multiple_of(PROGRESS_EVERY) {
            progress(&report);
        }
    }
    Ok(report)
}

async fn rewrite_one(
    store: &EncryptedStore,
    path: &object_store::path::Path,
    hash: &Hash,
) -> Result<(), String> {
    let data = async { store.get(path).await?.bytes().await }
        .await
        .map_err(|err| format!("reading it: {err}"))?;
    if Hash::of(&data) != *hash {
        return Err("its bytes don't match its hash, so it was left as it is".into());
    }
    store
        .put(path, PutPayload::from(data))
        .await
        .map_err(|err| format!("writing it again: {err}"))?;
    Ok(())
}

/// Rewrites every chunk sealed with `options.from` with the current version.
pub async fn rekey(
    pool: &PgPool,
    store: &EncryptedStore,
    options: &Options,
    progress: impl Fn(&Report),
) -> anyhow::Result<Report> {
    let key = store.key();
    if !key.has(options.from) {
        bail!(
            "the storage key has no version {} (it has {:?})",
            options.from,
            key.newest_first()
        );
    }
    if options.from == key.current() {
        bail!(
            "version {} is the current storage key version: run `otterflo-storage key rotate` \
             first, so there is a newer version to rewrite its chunks with",
            options.from
        );
    }
    scan(
        pool,
        store,
        options.from,
        options.jobs,
        !options.dry_run,
        progress,
    )
    .await
}

/// Counts the chunks sealed with `version` (`key drop` drops it only when none is).
pub async fn uses(
    pool: &PgPool,
    store: &EncryptedStore,
    version: u32,
    jobs: usize,
) -> anyhow::Result<Report> {
    scan(pool, store, version, jobs, false, |_| {}).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|arg| arg.to_string()).collect()
    }

    #[test]
    fn reads_its_arguments() {
        assert_eq!(
            parse_args(&args(&["--from", "1", "--jobs", "4", "--dry-run"])).unwrap(),
            Options {
                from: 1,
                jobs: 4,
                dry_run: true
            }
        );
        let message = |list: &[&str]| format!("{:#}", parse_args(&args(list)).unwrap_err());
        assert!(message(&[]).contains("needs --from"));
        assert!(message(&["--from", "x"]).contains("whole number"));
        assert!(message(&["--from", "1", "--jobs", "0"]).contains("--jobs"));
        assert!(message(&["--from", "1", "--all"]).contains("unknown option"));
    }
}
