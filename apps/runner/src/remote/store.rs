//! A remote runner's record of the runs it holds, in its data folder (`runs.json`), so it can
//! account for them after a restart: the same [`RunRecord`] server runners keep in Redis, plus
//! each run's lease. The file is readable by the runner's user only, and replaced whole on each
//! change (written aside, then renamed), so a crash never leaves half of it.
//!
//! Claims happen at the API for a remote runner, so `claim` here only keeps a run from starting
//! twice in this process. Heartbeats go to the API, not here.

use crate::records::{ParkedRun, RunRecord, RunStore};
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Default, Serialize, Deserialize)]
struct RecordFile {
    #[serde(default)]
    runs: Vec<RunRecord>,
    /// Leads parked while the agents they started work, by run: what each one's next claim
    /// carries on from (a wake comes back to the runner it ran on).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    parked: BTreeMap<String, ParkedRun>,
}

pub struct FileStore {
    path: PathBuf,
    records: Mutex<BTreeMap<String, RunRecord>>,
    parked: Mutex<BTreeMap<String, ParkedRun>>,
    alive: Mutex<HashMap<String, i64>>,
    stopping: Mutex<Vec<String>>,
}

/// Makes a folder readable by this user only, creating it when missing.
pub fn private_dir(dir: &Path) -> anyhow::Result<()> {
    std::fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

/// The runner's data folder: made `0700` when missing; an existing one loses every read and
/// write bit but its owner's, and keeps others' passing through (`0711`, as the install makes
/// it, so `otterflo-view` reaches its mount points under `views/`; contracts/run-locations.md,
/// "As built (stream 3, runner side)").
pub fn data_dir(dir: &Path) -> anyhow::Result<()> {
    if !dir.exists() {
        return private_dir(dir);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(dir)?.permissions().mode() & 0o7777;
        let kept = (mode & 0o700) | (mode & 0o011) | 0o700;
        if kept != mode & 0o777 {
            std::fs::set_permissions(dir, std::fs::Permissions::from_mode(kept))?;
        }
    }
    Ok(())
}

impl FileStore {
    /// Reads the record file, or starts an empty one. A file that can't be read is set aside
    /// (`runs.json.unreadable`): its runs are then ended by the API, which hears no heartbeat
    /// for them ("Lost runs").
    pub fn open(path: &Path) -> anyhow::Result<FileStore> {
        let (records, parked) = match std::fs::read(path) {
            Ok(bytes) => match serde_json::from_slice::<RecordFile>(&bytes) {
                Ok(file) => (
                    file.runs
                        .into_iter()
                        .map(|record| (record.run_id.clone(), record))
                        .collect(),
                    file.parked,
                ),
                Err(error) => {
                    let aside = path.with_extension("json.unreadable");
                    tracing::warn!(
                        "The runner's record {} can't be read ({error}); set aside as {}",
                        path.display(),
                        aside.display()
                    );
                    let _ = std::fs::rename(path, &aside);
                    (BTreeMap::new(), BTreeMap::new())
                }
            },
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                (BTreeMap::new(), BTreeMap::new())
            }
            Err(error) => return Err(error.into()),
        };
        Ok(FileStore {
            path: path.to_path_buf(),
            records: Mutex::new(records),
            parked: Mutex::new(parked),
            alive: Mutex::default(),
            stopping: Mutex::default(),
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Writes the records: aside first, readable by this user only, then in place. Callers hold
    /// the records' lock, then the parked leads'.
    fn save(
        &self,
        records: &BTreeMap<String, RunRecord>,
        parked: &BTreeMap<String, ParkedRun>,
    ) -> anyhow::Result<()> {
        let file = RecordFile {
            runs: records.values().cloned().collect(),
            parked: parked.clone(),
        };
        let bytes = serde_json::to_vec_pretty(&file)?;
        let aside = self.path.with_extension("json.tmp");
        {
            use std::io::Write;
            let mut options = std::fs::OpenOptions::new();
            options.write(true).create(true).truncate(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o600);
            }
            let mut out = options.open(&aside)?;
            #[cfg(unix)]
            {
                // A file left from before keeps its mode: set it again.
                use std::os::unix::fs::PermissionsExt;
                out.set_permissions(std::fs::Permissions::from_mode(0o600))?;
            }
            out.write_all(&bytes)?;
            out.sync_all()?;
        }
        std::fs::rename(&aside, &self.path)?;
        Ok(())
    }
}

#[async_trait]
impl RunStore for FileStore {
    async fn claim(&self, run_id: &str, _owner: &str) -> anyhow::Result<bool> {
        Ok(!self.records.lock().unwrap().contains_key(run_id))
    }

    async fn open(&self, record: &RunRecord) -> anyhow::Result<()> {
        let mut records = self.records.lock().unwrap();
        records.insert(record.run_id.clone(), record.clone());
        self.save(&records, &self.parked.lock().unwrap())
    }

    async fn close(&self, run_id: &str) -> anyhow::Result<bool> {
        let mut records = self.records.lock().unwrap();
        let removed = records.remove(run_id).is_some();
        if removed {
            self.save(&records, &self.parked.lock().unwrap())?;
        }
        Ok(removed)
    }

    async fn list(&self) -> anyhow::Result<Vec<RunRecord>> {
        Ok(self.records.lock().unwrap().values().cloned().collect())
    }

    async fn heartbeat(&self, owner: &str, now_ms: i64) -> anyhow::Result<()> {
        self.alive.lock().unwrap().insert(owner.into(), now_ms);
        Ok(())
    }

    async fn heartbeats(&self) -> anyhow::Result<HashMap<String, i64>> {
        Ok(self.alive.lock().unwrap().clone())
    }

    async fn withdraw(&self, owner: &str) -> anyhow::Result<()> {
        self.alive.lock().unwrap().remove(owner);
        Ok(())
    }

    async fn set_stopping(&self, owner: &str, stopping: bool) -> anyhow::Result<()> {
        let mut all = self.stopping.lock().unwrap();
        all.retain(|o| o != owner);
        if stopping {
            all.push(owner.into());
        }
        Ok(())
    }

    async fn is_stopping(&self, owner: &str) -> anyhow::Result<bool> {
        Ok(self.stopping.lock().unwrap().iter().any(|o| o == owner))
    }

    async fn park(&self, run_id: &str, parked: &ParkedRun) -> anyhow::Result<()> {
        let records = self.records.lock().unwrap();
        let mut all = self.parked.lock().unwrap();
        all.insert(run_id.to_string(), parked.clone());
        self.save(&records, &all)
    }

    async fn parked(&self, run_id: &str) -> anyhow::Result<Option<ParkedRun>> {
        Ok(self.parked.lock().unwrap().get(run_id).cloned())
    }

    async fn unpark(&self, run_id: &str) -> anyhow::Result<()> {
        let records = self.records.lock().unwrap();
        let mut all = self.parked.lock().unwrap();
        if all.remove(run_id).is_some() {
            self.save(&records, &all)?;
        }
        Ok(())
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn keeps_the_installs_passing_through_and_takes_away_reading() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("otterflo-data-dir-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mode = |dir: &Path| std::fs::metadata(dir).unwrap().permissions().mode() & 0o777;
        data_dir(&dir).unwrap();
        assert_eq!(mode(&dir), 0o700);
        for (set, then) in [
            (0o711, 0o711),
            (0o755, 0o711),
            (0o770, 0o710),
            (0o700, 0o700),
        ] {
            std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(set)).unwrap();
            data_dir(&dir).unwrap();
            assert_eq!(mode(&dir), then, "{set:o}");
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    pub(crate) fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "otterflo-runner-{name}-{}-{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        private_dir(&dir).unwrap();
        dir
    }

    fn record(run: &str, lease: Option<&str>) -> RunRecord {
        RunRecord {
            run_id: run.into(),
            owner: "remote-r1".into(),
            agent: "OpenCode".into(),
            harness: "opencode".into(),
            started_at: 1,
            lease: lease.map(str::to_string),
        }
    }

    #[tokio::test]
    async fn keeps_its_runs_with_their_leases_across_a_restart() {
        let dir = temp_dir("store");
        let path = dir.join("runs.json");
        let store = FileStore::open(&path).unwrap();
        assert!(store.claim("run-1", "remote-r1").await.unwrap());
        store
            .open(&record("run-1", Some("ofrl_one")))
            .await
            .unwrap();
        store
            .open(&record("run-2", Some("ofrl_two")))
            .await
            .unwrap();
        // A run on record isn't started twice here.
        assert!(!store.claim("run-1", "remote-r1").await.unwrap());
        assert!(store.close("run-2").await.unwrap());
        assert!(!store.close("run-2").await.unwrap());

        // A new process reads what the last one left.
        let again = FileStore::open(&path).unwrap();
        assert_eq!(
            again.list().await.unwrap(),
            vec![record("run-1", Some("ofrl_one"))]
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600, "the record holds leases: this user only");
            let dir_mode = std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777;
            assert_eq!(dir_mode, 0o700);
        }
        // Nothing is left aside after a write.
        assert!(!path.with_extension("json.tmp").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// A parked lead's carry-over keeps across a restart: its wake comes back to this runner.
    #[tokio::test]
    async fn keeps_a_parked_leads_carry_over_across_a_restart() {
        let dir = temp_dir("store-parked");
        let path = dir.join("runs.json");
        let store = FileStore::open(&path).unwrap();
        store
            .open(&record("run-1", Some("ofrl_one")))
            .await
            .unwrap();
        let parked = ParkedRun {
            turn: 1,
            changed_files: vec!["/Marketing/plan.md".into()],
            ..ParkedRun::default()
        };
        store.park("run-2", &parked).await.unwrap();
        let again = FileStore::open(&path).unwrap();
        assert_eq!(again.parked("run-2").await.unwrap(), Some(parked));
        assert_eq!(again.list().await.unwrap().len(), 1);
        again.unpark("run-2").await.unwrap();
        assert_eq!(
            FileStore::open(&path)
                .unwrap()
                .parked("run-2")
                .await
                .unwrap(),
            None
        );
        // A record file from before them reads with none.
        std::fs::write(&path, br#"{"runs":[]}"#).unwrap();
        assert_eq!(
            FileStore::open(&path)
                .unwrap()
                .parked("run-2")
                .await
                .unwrap(),
            None
        );
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn sets_aside_a_record_it_cannot_read() {
        let dir = temp_dir("store-bad");
        let path = dir.join("runs.json");
        std::fs::write(&path, b"{ not json").unwrap();
        let store = FileStore::open(&path).unwrap();
        assert!(store.list().await.unwrap().is_empty());
        assert!(path.with_extension("json.unreadable").exists());
        // Server records (no lease) read the same, and the lease stays out of their JSON.
        let plain = serde_json::to_value(record("run-3", None)).unwrap();
        assert!(plain.get("lease").is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
