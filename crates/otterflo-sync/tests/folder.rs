//! A workspace folder (`contracts/desktop.md`, "Workspace folder") against the dev stack: a
//! mirror with the folder rules. Documents sync both ways; a git clone at a repo folder's path,
//! generated folders, build output and what `.gitignore` covers never reach Otterflo, and never
//! come down from it either.

#[macro_use]
mod common;

use std::path::Path;
use std::process::Command;
use std::sync::{Arc, Mutex};

use common::{Account, eventually, temp_dir};
use otterflo_sync::{FolderRules, Mirror, MirrorListener, MirrorReport, SyncError};

fn folder(account: &Account, root: &Path, device: &str, rules: FolderRules) -> Arc<Mirror> {
    let engine = account.engine(&Mirror::state_dir_for(root), device);
    Arc::new(Mirror::with_rules(engine, root, rules).unwrap())
}

async fn pass(mirror: &Mirror) -> MirrorReport {
    let report = mirror.sync_once().await.unwrap();
    assert!(report.errors.is_empty(), "{:?}", report.errors);
    report
}

fn read(root: &Path, path: &str) -> Option<Vec<u8>> {
    std::fs::read(root.join(path)).ok()
}

fn put(root: &Path, path: &str, data: &[u8]) {
    let path = root.join(path);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, data).unwrap();
}

fn git(dir: &Path, args: &[&str]) {
    let output = Command::new("git")
        .args(args)
        .current_dir(dir)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_AUTHOR_NAME", "Alex Morgan")
        .env("GIT_AUTHOR_EMAIL", "alex@acme.example")
        .env("GIT_COMMITTER_NAME", "Alex Morgan")
        .env("GIT_COMMITTER_EMAIL", "alex@acme.example")
        .output()
        .expect("git runs");
    assert!(
        output.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
}

/// A repository on this machine to clone, standing in for GitHub.
fn origin(dir: &Path) -> std::path::PathBuf {
    let work = dir.join("origin-work");
    std::fs::create_dir_all(&work).unwrap();
    git(&work, &["init", "-q", "-b", "main"]);
    put(&work, "README.md", b"# app\n");
    put(&work, "src/main.ts", b"console.log('hi')\n");
    put(&work, ".gitignore", b"node_modules/\n");
    git(&work, &["add", "-A"]);
    git(&work, &["commit", "-q", "-m", "First"]);
    let bare = dir.join("origin.git");
    git(
        dir,
        &[
            "clone",
            "-q",
            "--bare",
            work.to_str().unwrap(),
            bare.to_str().unwrap(),
        ],
    );
    bare
}

fn has_git() -> bool {
    Command::new("git").arg("--version").output().is_ok()
}

#[tokio::test]
async fn a_workspace_folder_syncs_documents_and_leaves_repos_to_git() {
    if !has_git() {
        eprintln!("skipping: no git on this machine");
        return;
    }
    let account = account_or_skip!("folder");
    let storage = account.storage().await;
    let dir = temp_dir("folder");
    let root = dir.join("acme");
    // The repo mount's folder, as the API makes it: empty in storage.
    let app = storage.create_folder(&account.marketing, "app").await;
    let rules = FolderRules {
        repos: vec!["/Marketing/app".into()],
        ..FolderRules::default()
    };
    let a = folder(&account, &root, "Alex's Mac", rules.clone());

    // The team folders come down; the repo folder is git's, so the sync leaves it alone.
    let first = pass(&a).await;
    assert!(root.join("Marketing").is_dir());
    assert!(
        !first
            .created_local_folders
            .contains(&"/Marketing/app".to_string()),
        "{first:?}"
    );

    // The person's own git clones the repo at its path.
    let bare = origin(&dir);
    git(
        &root.join("Marketing"),
        &["clone", "-q", bare.to_str().unwrap(), "app"],
    );
    assert!(root.join("Marketing/app/.git").is_dir());
    put(&root, "Marketing/app/node_modules/left-pad/index.js", b"x");
    put(&root, "Marketing/app/notes.md", b"uncommitted, still git's");

    // Documents, and the folders tools make beside them.
    put(&root, "Marketing/plan.md", b"# Plan");
    put(&root, "Marketing/site/package.json", b"{}");
    put(&root, "Marketing/site/index.md", b"Home");
    put(
        &root,
        "Marketing/site/node_modules/react/index.js",
        b"react",
    );
    put(&root, "Marketing/site/dist/index.html", b"<html>");
    put(&root, "Marketing/site/.gitignore", b"*.log\n/private/\n");
    put(&root, "Marketing/site/server.log", b"log");
    put(&root, "Marketing/site/private/keys.md", b"secret");
    put(&root, "Marketing/tool/env/pyvenv.cfg", b"home = /usr");
    put(&root, "Marketing/tool/env/lib/site.py", b"x");
    put(
        &root,
        "Marketing/scratch/.git/HEAD",
        b"ref: refs/heads/main\n",
    );
    put(&root, "Marketing/scratch/draft.md", b"a local checkout");
    put(
        &root,
        "Marketing/dist/flyer.md",
        b"documents, no project file",
    );
    put(&root, "CLAUDE.md", b"generated, at the root");
    // The app's Favorites folder: links to starred files, on this computer only (macOS and Linux).
    std::fs::create_dir_all(root.join("Favorites")).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink("../Marketing/plan.md", root.join("Favorites/plan.md")).unwrap();
    let up = pass(&a).await;
    for path in [
        "/Marketing/plan.md",
        "/Marketing/site/package.json",
        "/Marketing/site/index.md",
        "/Marketing/site/.gitignore",
        "/Marketing/dist/flyer.md",
    ] {
        assert!(
            storage.resolve(path).await.is_some(),
            "{path} uploaded: {up:?}"
        );
    }
    for path in [
        "/Marketing/app/README.md",
        "/Marketing/app/notes.md",
        "/Marketing/app/.git",
        "/Marketing/app/node_modules",
        "/Marketing/site/node_modules",
        "/Marketing/site/dist",
        "/Marketing/site/server.log",
        "/Marketing/site/private",
        "/Marketing/tool/env",
        "/Marketing/scratch",
        "/CLAUDE.md",
        "/Favorites",
    ] {
        assert!(storage.resolve(path).await.is_none(), "{path} stays here");
    }
    assert!(
        up.skipped
            .iter()
            .all(|note| !note.starts_with("/CLAUDE.md") && !note.starts_with("/Favorites")),
        "files at the root and the Favorites folder stay quietly: {:?}",
        up.skipped
    );
    assert!(pass(&a).await.is_quiet());

    // An edit in Otterflo comes down; one here goes up.
    let plan = storage.resolve("/Marketing/plan.md").await.unwrap();
    let plan_id = plan["id"].as_str().unwrap().to_string();
    let version = plan["version"].as_u64().unwrap();
    assert_eq!(
        storage
            .save(&plan_id, version, b"# Plan, from the web")
            .await,
        200
    );
    let down = pass(&a).await;
    assert_eq!(down.downloaded, ["/Marketing/plan.md"]);
    assert_eq!(
        read(&root, "Marketing/plan.md").unwrap(),
        b"# Plan, from the web"
    );
    put(&root, "Marketing/plan.md", b"# Plan, edited here");
    let edited = pass(&a).await;
    assert_eq!(edited.uploaded, ["/Marketing/plan.md"]);
    assert_eq!(storage.read(&plan_id).await, b"# Plan, edited here");

    // What someone puts in Otterflo where this folder never syncs stays there.
    let app_id = app["id"].as_str().unwrap();
    storage
        .upload(app_id, "from-the-web.md", b"not git's")
        .await;
    let site = storage.resolve("/Marketing/site").await.unwrap();
    let site_id = site["id"].as_str().unwrap().to_string();
    let modules = storage.create_folder(&site_id, "node_modules").await;
    storage
        .upload(modules["id"].as_str().unwrap(), "pkg.js", b"x")
        .await;
    storage.upload(&site_id, "web.log", b"log").await;
    let quiet = pass(&a).await;
    assert!(quiet.downloaded.is_empty(), "{quiet:?}");
    assert!(read(&root, "Marketing/app/from-the-web.md").is_none());
    assert!(read(&root, "Marketing/site/web.log").is_none());
    assert_eq!(
        read(&root, "Marketing/app/notes.md").unwrap(),
        b"uncommitted, still git's"
    );

    // A .gitignore from Otterflo comes down first, and covers what comes with it.
    let notes = storage.create_folder(&account.marketing, "notes").await;
    let notes_id = notes["id"].as_str().unwrap().to_string();
    storage.upload(&notes_id, ".gitignore", b"draft-*\n").await;
    storage.upload(&notes_id, "draft-1.md", b"a draft").await;
    storage.upload(&notes_id, "final.md", b"final").await;
    let notes_down = pass(&a).await;
    assert!(
        read(&root, "Marketing/notes/.gitignore").is_some(),
        "{notes_down:?}"
    );
    assert_eq!(read(&root, "Marketing/notes/final.md").unwrap(), b"final");
    assert!(
        read(&root, "Marketing/notes/draft-1.md").is_none(),
        "{notes_down:?}"
    );

    // Something synced that a new .gitignore line covers stops syncing, on both sides.
    put(
        &root,
        "Marketing/site/.gitignore",
        b"*.log\n/private/\nindex.md\n",
    );
    pass(&a).await;
    let index = storage.resolve("/Marketing/site/index.md").await.unwrap();
    let index_version = index["version"].as_u64().unwrap();
    put(&root, "Marketing/site/index.md", b"Home, changed here only");
    pass(&a).await;
    std::fs::remove_file(root.join("Marketing/site/index.md")).unwrap();
    pass(&a).await;
    let still = storage.resolve("/Marketing/site/index.md").await.unwrap();
    assert_eq!(
        still["version"].as_u64().unwrap(),
        index_version,
        "never uploaded again"
    );

    // A second Mac with the same rules gets the documents, and nothing git or tools own.
    let other_root = dir.join("other");
    let b = folder(&account, &other_root, "Sam's Mac", rules);
    pass(&b).await;
    assert_eq!(
        read(&other_root, "Marketing/plan.md").unwrap(),
        b"# Plan, edited here"
    );
    assert_eq!(
        read(&other_root, "Marketing/site/package.json").unwrap(),
        b"{}"
    );
    assert_eq!(
        read(&other_root, "Marketing/dist/flyer.md").unwrap(),
        b"documents, no project file"
    );
    assert!(
        !other_root.join("Marketing/app").exists(),
        "the repo folder waits for git"
    );
    assert!(!other_root.join("Marketing/site/node_modules").exists());
    assert!(read(&other_root, "Marketing/notes/draft-1.md").is_none());

    // A repo unmounted in Otterflo keeps its clone here, and nothing in it uploads.
    a.set_rules(Some(FolderRules::default()));
    pass(&a).await;
    assert!(storage.resolve("/Marketing/app/README.md").await.is_none());
    assert!(storage.resolve("/Marketing/app/notes.md").await.is_none());
    assert!(root.join("Marketing/app/README.md").is_file());
}

#[tokio::test]
async fn a_left_out_team_folder_stays_out_until_added() {
    let account = account_or_skip!("folder-left-out");
    let storage = account.storage().await;
    let root = temp_dir("folder-left-out").join("acme");
    storage.upload(&account.finance, "q4.md", b"Q4").await;
    let a = folder(
        &account,
        &root,
        "Alex's Mac",
        FolderRules {
            left_out: vec!["/Finance".into()],
            ..FolderRules::default()
        },
    );
    pass(&a).await;
    assert!(root.join("Marketing").is_dir());
    assert!(!root.join("Finance").exists());
    put(&root, "Finance/local.md", b"made while left out");
    pass(&a).await;
    assert!(storage.resolve("/Finance/local.md").await.is_none());

    // "Add": it comes down, and what was made here merges.
    a.set_rules(Some(FolderRules::default()));
    let added = pass(&a).await;
    assert_eq!(read(&root, "Finance/q4.md").unwrap(), b"Q4", "{added:?}");
    assert!(storage.resolve("/Finance/local.md").await.is_some());
}

// It blocks a read with Unix modes.
#[cfg(unix)]
#[tokio::test]
async fn leaving_a_team_folder_out_uploads_its_changes_first() {
    let account = account_or_skip!("folder-leaving");
    let storage = account.storage().await;
    let root = temp_dir("folder-leaving").join("acme");
    storage.upload(&account.finance, "q4.md", b"Q4").await;
    let a = folder(&account, &root, "Alex's Mac", FolderRules::default());
    pass(&a).await;
    assert_eq!(read(&root, "Finance/q4.md").unwrap(), b"Q4");

    // Made and changed here, not uploaded yet, when the person leaves Finance out.
    put(&root, "Finance/q4.md", b"Q4, revised here");
    put(&root, "Finance/notes/new.md", b"made here");
    a.update_rules(|rules| rules.leave_out("/Finance"));

    // A change that can't upload keeps the folder syncing: nothing is left behind.
    let blocked = root.join("Finance/notes/new.md");
    set_mode(&blocked, 0o000);
    let first = a.sync_once().await.unwrap();
    assert!(first.left_out.is_empty(), "{first:?}");
    assert!(a.rules().unwrap().is_leaving("/Finance"));
    assert!(storage.resolve("/Finance/notes/new.md").await.is_none());

    // Once it can, it uploads, and only then is Finance left out.
    set_mode(&blocked, 0o644);
    let second = pass(&a).await;
    assert_eq!(second.left_out, ["/Finance"], "{second:?}");
    let rules = a.rules().unwrap();
    assert!(rules.is_left_out("/Finance") && rules.leaving.is_empty());
    assert!(storage.resolve("/Finance/notes/new.md").await.is_some());
    let q4 = storage.resolve("/Finance/q4.md").await.unwrap();
    assert_eq!(
        storage.read(q4["id"].as_str().unwrap()).await,
        b"Q4, revised here"
    );

    // Left out: its files here stay as they are, and nothing comes down or goes up.
    storage.upload(&account.finance, "q1.md", b"Q1").await;
    put(&root, "Finance/later.md", b"after it was left out");
    std::fs::remove_file(root.join("Finance/q4.md")).unwrap();
    pass(&a).await;
    assert!(read(&root, "Finance/q1.md").is_none());
    assert!(storage.resolve("/Finance/later.md").await.is_none());
    assert!(
        storage.resolve("/Finance/q4.md").await.is_some(),
        "a file gone here stays in Otterflo"
    );
    assert_eq!(read(&root, "Finance/notes/new.md").unwrap(), b"made here");

    // Undo: it comes back, and what was made here meanwhile merges.
    a.update_rules(|rules| rules.add_back("/Finance"));
    pass(&a).await;
    assert_eq!(read(&root, "Finance/q1.md").unwrap(), b"Q1");
    assert!(storage.resolve("/Finance/later.md").await.is_some());
}

#[tokio::test]
async fn a_team_folder_added_back_before_it_finished_leaving_keeps_syncing() {
    let account = account_or_skip!("folder-leaving-undo");
    let storage = account.storage().await;
    let root = temp_dir("folder-leaving-undo").join("acme");
    let a = folder(&account, &root, "Alex's Mac", FolderRules::default());
    pass(&a).await;
    put(&root, "Marketing/plan.md", b"# Plan");
    a.update_rules(|rules| rules.leave_out("/Marketing"));
    a.update_rules(|rules| rules.add_back("/Marketing"));
    let report = pass(&a).await;
    assert!(report.left_out.is_empty());
    assert!(storage.resolve("/Marketing/plan.md").await.is_some());
    // Nothing waits in a folder whose files all synced: it is left out in one pass.
    a.update_rules(|rules| rules.leave_out("/Marketing"));
    assert_eq!(pass(&a).await.left_out, ["/Marketing"]);
}

#[cfg(unix)]
fn set_mode(path: &Path, mode: u32) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode)).unwrap();
}

#[tokio::test]
async fn a_folder_that_went_away_deletes_nothing() {
    let account = account_or_skip!("folder-gone");
    let storage = account.storage().await;
    let dir = temp_dir("folder-gone");
    let root = dir.join("acme");
    let a = folder(&account, &root, "Alex's Mac", FolderRules::default());
    put(&root, "Marketing/plan.md", b"# Plan");
    pass(&a).await;
    assert!(storage.resolve("/Marketing/plan.md").await.is_some());

    // Moved away (or its drive unplugged): passes fail, and Otterflo keeps everything.
    std::fs::rename(&root, dir.join("moved")).unwrap();
    assert!(a.sync_once().await.is_err());
    assert!(storage.resolve("/Marketing/plan.md").await.is_some());
    std::fs::create_dir_all(root.join("Marketing")).unwrap();
    assert!(
        a.sync_once().await.is_err(),
        "an empty folder in its place isn't it either"
    );
    assert!(storage.resolve("/Marketing/plan.md").await.is_some());
}

#[derive(Default)]
struct Heard {
    changed: Mutex<Vec<String>>,
    passes: Mutex<(usize, usize)>,
}

impl MirrorListener for Heard {
    fn changed_here(&self, paths: &[String]) {
        self.changed.lock().unwrap().extend(paths.iter().cloned());
    }
    fn pass_started(&self) {
        self.passes.lock().unwrap().0 += 1;
    }
    fn pass_ended(&self, _result: &Result<MirrorReport, SyncError>) {
        self.passes.lock().unwrap().1 += 1;
    }
}

#[tokio::test]
async fn a_running_folder_tells_its_listener() {
    let account = account_or_skip!("folder-listener");
    let storage = account.storage().await;
    let root = temp_dir("folder-listener").join("acme");
    let a = folder(&account, &root, "Alex's Mac", FolderRules::default());
    let heard = Arc::new(Heard::default());
    let (stop, stopped) = tokio::sync::watch::channel(false);
    let running = tokio::spawn(a.clone().run_with(stopped, heard.clone()));
    assert!(eventually(20, || async { root.join("Marketing").is_dir() }).await);

    put(&root, "Marketing/heard.md", b"the watcher saw it");
    assert!(
        eventually(20, || async {
            storage.resolve("/Marketing/heard.md").await.is_some()
        })
        .await
    );
    assert!(
        heard
            .changed
            .lock()
            .unwrap()
            .iter()
            .any(|path| path == "/Marketing/heard.md"),
        "{:?}",
        heard.changed.lock().unwrap()
    );
    stop.send(true).unwrap();
    running.await.unwrap().unwrap();
    let (started, ended) = *heard.passes.lock().unwrap();
    assert!(
        started >= 2 && started == ended,
        "{started} started, {ended} ended"
    );
}

/// `contracts/desktop.md`, "Marks and locks on the drive": a workspace folder keeps a design's
/// own files locked and the team's tasks folder where it is.
#[tokio::test]
async fn otterflos_own_files_and_folders_stay_put_in_a_workspace_folder() {
    use otterflo_sync::lock::{is_locked, unlock};
    let account = account_or_skip!("folder-own");
    let storage = account.storage().await;
    let root = temp_dir("folder-own").join("acme");
    // A design, and the team's tasks folder (made unless the API made it with the team).
    let design = storage
        .create_folder(&account.marketing, "Social posts")
        .await;
    let design = design["id"].as_str().unwrap().to_string();
    let manifest = storage.upload(&design, "design.json", b"{}").await;
    let manifest = manifest["id"].as_str().unwrap().to_string();
    storage
        .upload(&design, "index.html", b"<html></html>")
        .await;
    storage.upload(&design, "notes.md", b"mine").await;
    let tasks = match storage.resolve("/Marketing/tasks").await {
        Some(node) => node,
        None => storage.create_folder(&account.marketing, "tasks").await,
    };
    let tasks = tasks["id"].as_str().unwrap().to_string();
    storage
        .upload(&tasks, "MKT-1 Draft.md", b"---\ntitle: Draft\n---\n")
        .await;
    let a = folder(&account, &root, "Alex's Mac", FolderRules::default());
    pass(&a).await;
    let own = |name: &str| root.join("Marketing/Social posts").join(name);
    assert!(is_locked(&own("design.json")));
    assert!(is_locked(&own("index.html")));
    assert!(!is_locked(&own("notes.md")), "the person's");

    // Otterflo changes it: the mirror unlocks, writes and locks it again.
    assert_eq!(storage.save(&manifest, 1, b"{\"order\":[]}").await, 200);
    pass(&a).await;
    let saved = b"{\"order\":[]}".to_vec();
    assert_eq!(
        read(&root, "Marketing/Social posts/design.json"),
        Some(saved.clone())
    );
    assert!(is_locked(&own("design.json")));

    // Changed here anyway (unlocked first): put back, never uploaded.
    unlock(&own("design.json")).unwrap();
    std::fs::write(own("design.json"), b"{\"broken\":").unwrap();
    pass(&a).await;
    assert_eq!(
        read(&root, "Marketing/Social posts/design.json"),
        Some(saved.clone())
    );
    assert_eq!(storage.read(&manifest).await, saved);
    assert!(is_locked(&own("design.json")));

    // Deleted here: it comes back.
    unlock(&own("index.html")).unwrap();
    std::fs::remove_file(own("index.html")).unwrap();
    pass(&a).await;
    pass(&a).await;
    assert!(is_locked(&own("index.html")));
    assert!(
        storage
            .resolve("/Marketing/Social posts/index.html")
            .await
            .is_some()
    );

    // The team's tasks folder renamed here goes back; deleted here, it comes back with its tasks.
    std::fs::rename(root.join("Marketing/tasks"), root.join("Marketing/todo")).unwrap();
    pass(&a).await;
    assert!(root.join("Marketing/tasks/MKT-1 Draft.md").is_file());
    assert!(!root.join("Marketing/todo").exists());
    assert!(storage.resolve("/Marketing/todo").await.is_none());
    std::fs::remove_dir_all(root.join("Marketing/tasks")).unwrap();
    pass(&a).await;
    pass(&a).await;
    assert!(root.join("Marketing/tasks/MKT-1 Draft.md").is_file());
    assert!(
        storage
            .resolve("/Marketing/tasks/MKT-1 Draft.md")
            .await
            .is_some()
    );

    // A whole design moved to the Trash here goes, its own files with it (a locked file doesn't
    // keep its folder from moving).
    let trash = root.parent().unwrap().join("Trash");
    std::fs::create_dir_all(&trash).unwrap();
    std::fs::rename(
        root.join("Marketing/Social posts"),
        trash.join("Social posts"),
    )
    .unwrap();
    pass(&a).await;
    assert!(storage.resolve("/Marketing/Social posts").await.is_none());
    otterflo_sync::mirror::release_locks(&trash);
    otterflo_sync::mirror::release_locks(&root);
}
