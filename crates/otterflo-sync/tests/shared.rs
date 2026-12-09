//! Shared with you on the Mac (`contracts/person-shares.md`, "On the Mac"), against a small fake
//! of the storage service in this process: the drive's engine and a workspace folder's mirror. No
//! dev stack needed.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use otterflo_sync::shared::SHARED_FOLDER_ID;
use otterflo_sync::{
    Credentials, CredentialsError, Engine, EngineConfig, ItemChanges, ItemKind, ItemVersion,
    StorageToken, SyncError, TokenRequest,
};
#[cfg(unix)]
use otterflo_sync::{FolderRules, Mirror};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

// ---- the fake storage service ----

#[derive(Default)]
struct Fake {
    /// The whole tree, as the storage service answers it for the person's token.
    nodes: Vec<Value>,
    cursor: u64,
    /// What `GET /v1/tree?since=` answers next: changed nodes and removed ids.
    delta: Option<(Vec<Value>, Vec<String>)>,
    contents: HashMap<String, Vec<u8>>,
    /// Every request but reads: `PATCH /v1/nodes/n1`.
    writes: Vec<String>,
}

type Shared = Arc<Mutex<Fake>>;

fn node(id: &str, parent: Option<&str>, root: &str, kind: &str, name: &str, path: &str) -> Value {
    json!({
        "id": id, "parentId": parent, "rootId": root, "kind": kind, "name": name, "path": path,
        "size": if kind == "file" { json!(0) } else { Value::Null },
        "version": if kind == "file" { json!(1) } else { Value::Null },
        "mediaType": null, "contentHash": null,
        "createdAt": "2026-12-08T10:00:00.000Z", "updatedAt": "2026-12-08T10:00:00.000Z",
        "updatedBy": { "userId": "u_sam", "name": "Sam Taylor" }
    })
}

/// A file node with content, its hash and size as the storage service has them.
fn file(
    fake: &mut Fake,
    id: &str,
    parent: &str,
    root: &str,
    name: &str,
    path: &str,
    data: &[u8],
) -> Value {
    let content = otterflo_chunk::scan(data).unwrap();
    let mut value = node(id, Some(parent), root, "file", name, path);
    value["size"] = json!(data.len());
    value["contentHash"] = json!(content.hash.to_hex());
    fake.contents.insert(id.into(), data.to_vec());
    value
}

fn respond(status: u16, body: Value) -> Vec<u8> {
    let body = body.to_string();
    format!(
        "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
    .into_bytes()
}

fn answer(fake: &Shared, method: &str, target: &str) -> Vec<u8> {
    let mut fake = fake.lock().unwrap();
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let params: HashMap<&str, &str> = query
        .split('&')
        .filter_map(|pair| pair.split_once('='))
        .collect();
    let cursor = fake.cursor.to_string();
    if method != "GET" {
        fake.writes.push(format!("{method} {path}"));
        return respond(
            403,
            json!({ "error": { "code": "forbidden", "message": "Only its owner can rename, move or delete a shared item." } }),
        );
    }
    if path == "/v1/tree" {
        if params.contains_key("since") {
            let (nodes, removed) = fake.delta.take().unwrap_or_default();
            return respond(
                200,
                json!({ "cursor": cursor, "full": false, "nodes": nodes, "removed": removed }),
            );
        }
        if params.contains_key("limit") {
            return respond(200, json!({ "cursor": cursor, "nodes": [] }));
        }
        if let Some(under) = params.get("under") {
            let nodes: Vec<&Value> = fake
                .nodes
                .iter()
                .filter(|n| n["parentId"] == *under)
                .collect();
            return respond(200, json!({ "cursor": cursor, "nodes": nodes }));
        }
        if params.contains_key("depth") {
            let nodes: Vec<&Value> = fake
                .nodes
                .iter()
                .filter(|n| n["parentId"].is_null())
                .collect();
            return respond(200, json!({ "cursor": cursor, "nodes": nodes }));
        }
        return respond(
            200,
            json!({ "cursor": cursor, "full": true, "nodes": fake.nodes, "removed": [] }),
        );
    }
    if let Some(rest) = path.strip_prefix("/v1/nodes/") {
        if let Some(id) = rest.strip_suffix("/manifest") {
            let Some(data) = fake.contents.get(id) else {
                return respond(
                    404,
                    json!({ "error": { "code": "not_found", "message": "no" } }),
                );
            };
            let content = otterflo_chunk::scan(&data[..]).unwrap();
            let manifest = otterflo_chunk::Manifest::new(id, 1, &content);
            return respond(200, serde_json::to_value(manifest).unwrap());
        }
        return match fake.nodes.iter().find(|n| n["id"] == rest) {
            Some(found) => respond(200, found.clone()),
            None => respond(
                404,
                json!({ "error": { "code": "not_found", "message": "Node not found" } }),
            ),
        };
    }
    respond(
        404,
        json!({ "error": { "code": "not_found", "message": "no route" } }),
    )
}

async fn serve(fake: Shared) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                return;
            };
            let fake = fake.clone();
            tokio::spawn(async move {
                let mut buffer = Vec::new();
                let mut chunk = [0u8; 4096];
                let head_end = loop {
                    let Ok(read) = socket.read(&mut chunk).await else {
                        return;
                    };
                    if read == 0 {
                        return;
                    }
                    buffer.extend_from_slice(&chunk[..read]);
                    if let Some(at) = buffer.windows(4).position(|w| w == b"\r\n\r\n") {
                        break at + 4;
                    }
                };
                let head = String::from_utf8_lossy(&buffer[..head_end]).to_string();
                let length: usize = head
                    .lines()
                    .find_map(|line| {
                        let (name, value) = line.split_once(':')?;
                        name.eq_ignore_ascii_case("content-length")
                            .then(|| value.trim().parse().ok())?
                    })
                    .unwrap_or(0);
                while buffer.len() < head_end + length {
                    let Ok(read) = socket.read(&mut chunk).await else {
                        return;
                    };
                    if read == 0 {
                        break;
                    }
                    buffer.extend_from_slice(&chunk[..read]);
                }
                let mut first = head.lines().next().unwrap_or_default().split(' ');
                let (method, target) = (
                    first.next().unwrap_or_default(),
                    first.next().unwrap_or_default(),
                );
                let reply = answer(&fake, method, target);
                let _ = socket.write_all(&reply).await;
                let _ = socket.shutdown().await;
            });
        }
    });
    url
}

/// Mints fake tokens (unsigned: the engine reads claims, the storage service checks them) with
/// the items the test sets. Each lives 30 seconds, so the engine asks again at every request and
/// sees the items change at once.
struct Tokens {
    url: String,
    items: Mutex<Value>,
}

#[async_trait::async_trait]
impl Credentials for Tokens {
    async fn storage_token(&self, _: TokenRequest) -> Result<StorageToken, CredentialsError> {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs();
        let claims = json!({
            "ws": "ws-1", "exp": now + 30,
            "roots": { "sales": ["list", "read", "write"] },
            "items": self.items.lock().unwrap().clone(),
        });
        Ok(StorageToken {
            token: format!(
                "eyJhbGciOiJFZERTQSJ9.{}.c2ln",
                URL_SAFE_NO_PAD.encode(claims.to_string())
            ),
            storage_url: self.url.clone(),
        })
    }

    async fn move_ticket(&self, _: String, _: String) -> Result<String, CredentialsError> {
        Err(CredentialsError::Failed {
            message: "no tickets here".into(),
        })
    }
}

fn temp_dir(name: &str) -> PathBuf {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../target/tmp/otterflo-sync-shared")
        .join(format!("{name}-{}", uuid::Uuid::new_v4().simple()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn engine(state_dir: &Path, credentials: Arc<Tokens>) -> Arc<Engine> {
    Engine::open(
        EngineConfig {
            workspace_id: "ws-1".into(),
            state_dir: state_dir.to_string_lossy().into_owned(),
            temp_dir: None,
            device_name: Some("Alex's Mac".into()),
            cache_max_bytes: None,
            display_name: Some("Acme".into()),
        },
        credentials,
    )
    .unwrap()
}

const PLAN: &str = "Offsite plan (Sam Taylor).md";

/// Sales (a team folder with a file), and three items others shared: a file to view, a folder to
/// edit with a file in it, and a folder to view.
fn setup(fake: &mut Fake) -> Value {
    fake.cursor = 7;
    let s1 = file(
        fake,
        "s1",
        "sales",
        "sales",
        "notes.md",
        "/Sales/notes.md",
        b"Sales notes",
    );
    let n1 = file(
        fake,
        "n1",
        "owner-f",
        "priv-sam",
        "Offsite plan.md",
        &format!("/Shared with you/{PLAN}"),
        b"# Plan",
    );
    let c1 = file(
        fake,
        "c1",
        "n2",
        "priv-dana",
        "q1.csv",
        "/Shared with you/Rate card/q1.csv",
        b"a,b",
    );
    fake.nodes = vec![
        node("sales", None, "sales", "folder", "Sales", "/Sales"),
        s1,
        n1,
        node(
            "n2",
            Some("owner-g"),
            "priv-dana",
            "folder",
            "Rate card",
            "/Shared with you/Rate card",
        ),
        c1,
        node(
            "n3",
            Some("owner-f"),
            "priv-sam",
            "folder",
            "Brief",
            "/Shared with you/Brief",
        ),
    ];
    json!([
        { "node": "n1", "root": "priv-sam", "actions": ["list", "read"], "as": PLAN },
        { "node": "n2", "root": "priv-dana", "actions": ["list", "read", "write"], "as": "Rate card" },
        { "node": "n3", "root": "priv-sam", "actions": ["list", "read"], "as": "Brief" }
    ])
}

fn ids(items: &[otterflo_sync::SyncItem]) -> Vec<String> {
    let mut ids: Vec<String> = items.iter().map(|item| item.id.clone()).collect();
    ids.sort();
    ids
}

#[tokio::test]
async fn the_drive_shows_shared_with_you_only_while_something_is_shared() {
    let fake: Shared = Arc::default();
    let url = serve(fake.clone()).await;
    let credentials = Arc::new(Tokens {
        url,
        items: Mutex::new(json!([])),
    });
    let dir = temp_dir("drive");
    let engine = engine(&dir, credentials.clone());

    // Nothing shared: no folder, and the items (were they in the tree) stay out.
    let items = setup(&mut fake.lock().unwrap());
    let shared_nodes: Vec<Value> = fake.lock().unwrap().nodes.drain(2..).collect();
    let all = engine.enumerate_working_set(None).await.unwrap();
    assert_eq!(ids(&all.items), ["s1", "sales"]);
    let top = engine.enumerate_items("root", None).await.unwrap();
    assert_eq!(ids(&top.items), ["sales"]);

    // Sam and Dana share: the token names the items, and the tree has them.
    fake.lock().unwrap().nodes.extend(shared_nodes.clone());
    *credentials.items.lock().unwrap() = items;
    let anchor = engine.current_anchor().await.unwrap();
    assert!(
        matches!(
            engine.enumerate_changes(&anchor).await,
            Err(SyncError::AnchorExpired)
        ),
        "a new item reads the tree whole"
    );
    let all = engine.enumerate_working_set(None).await.unwrap();
    assert_eq!(
        ids(&all.items),
        ["c1", "n1", "n2", "n3", "s1", "sales", SHARED_FOLDER_ID]
    );
    let by_id: HashMap<String, otterflo_sync::SyncItem> = all
        .items
        .into_iter()
        .map(|item| (item.id.clone(), item))
        .collect();

    let folder = &by_id[SHARED_FOLDER_ID];
    assert_eq!(
        (
            folder.name.as_str(),
            folder.path.as_str(),
            folder.parent_id.as_str()
        ),
        ("Shared with you", "/Shared with you", "root")
    );
    assert!(
        folder.capabilities.read
            && !folder.capabilities.add_children
            && !folder.capabilities.rename
            && !folder.capabilities.delete
    );

    // A file given to view: under its name for this person, read only, never renamed or deleted.
    let plan = &by_id["n1"];
    assert_eq!(plan.parent_id, SHARED_FOLDER_ID);
    assert_eq!(plan.name, PLAN);
    assert_eq!(plan.path, format!("/Shared with you/{PLAN}"));
    assert!(
        plan.capabilities.read
            && !plan.capabilities.write
            && !plan.capabilities.rename
            && !plan.capabilities.delete
    );
    // A folder given to edit: things are added in it, it isn't renamed, moved or deleted itself.
    let rate = &by_id["n2"];
    assert!(
        rate.capabilities.add_children
            && !rate.capabilities.rename
            && !rate.capabilities.reparent
            && !rate.capabilities.delete
    );
    let csv = &by_id["c1"];
    assert_eq!(csv.path, "/Shared with you/Rate card/q1.csv");
    assert!(csv.capabilities.write && csv.capabilities.rename && csv.capabilities.delete);
    // A folder given to view: nothing is added.
    assert!(!by_id["n3"].capabilities.add_children);
    // The owner's real folder never shows; Sales keeps its own rules.
    assert!(by_id["s1"].capabilities.write);

    // The folder at the top, and the items in it.
    let top = engine.enumerate_items("root", None).await.unwrap();
    assert_eq!(ids(&top.items), ["sales", SHARED_FOLDER_ID]);
    let inside = engine
        .enumerate_items(SHARED_FOLDER_ID, None)
        .await
        .unwrap();
    assert_eq!(ids(&inside.items), ["n1", "n2", "n3"]);
    assert_eq!(
        engine.item(SHARED_FOLDER_ID).await.unwrap().name,
        "Shared with you"
    );

    // Renaming, moving or deleting an item, or changing one given to view: put back, nothing sent.
    let base = ItemVersion {
        content: "1".into(),
        metadata: "1".into(),
    };
    let back = engine
        .modify_item(
            "n1",
            &base,
            &ItemChanges {
                name: Some("Mine.md".into()),
                ..Default::default()
            },
            None,
            None,
        )
        .await
        .unwrap();
    assert_eq!(back.item.name, PLAN);
    let moved = engine
        .modify_item(
            "c1",
            &base,
            &ItemChanges {
                parent_id: Some("sales".into()),
                ..Default::default()
            },
            None,
            None,
        )
        .await
        .unwrap();
    assert_eq!(moved.item.parent_id, "n2", "nothing leaves its item");
    assert!(matches!(
        engine.delete_item("n1", &base).await,
        Err(SyncError::DeletionRejected { .. })
    ));
    assert!(matches!(
        engine.delete_item("n2", &base).await,
        Err(SyncError::DeletionRejected { .. })
    ));
    assert!(matches!(
        engine.delete_item(SHARED_FOLDER_ID, &base).await,
        Err(SyncError::DeletionRejected { .. })
    ));
    assert!(matches!(
        engine
            .create_item(
                SHARED_FOLDER_ID,
                "new.md",
                ItemKind::Folder,
                None,
                None,
                None
            )
            .await,
        Err(SyncError::NotPermitted { .. })
    ));
    assert!(matches!(
        engine
            .create_item("n3", "notes", ItemKind::Folder, None, None, None)
            .await,
        Err(SyncError::NotPermitted { .. })
    ));
    assert!(
        fake.lock().unwrap().writes.is_empty(),
        "{:?}",
        fake.lock().unwrap().writes
    );

    // Sam stops sharing the plan: the tree is read whole again, and it leaves the folder.
    {
        let mut fake = fake.lock().unwrap();
        fake.nodes.retain(|n| n["id"] != "n1");
        fake.cursor = 8;
    }
    credentials
        .items
        .lock()
        .unwrap()
        .as_array_mut()
        .unwrap()
        .retain(|item| item["node"] != "n1");
    let anchor = engine.current_anchor().await.unwrap();
    assert!(matches!(
        engine.enumerate_changes(&anchor).await,
        Err(SyncError::AnchorExpired)
    ));
    let all = engine.enumerate_working_set(None).await.unwrap();
    assert_eq!(
        ids(&all.items),
        ["c1", "n2", "n3", "s1", "sales", SHARED_FOLDER_ID]
    );

    // Changes since: the item set is the same, so they come as usual; the folder goes with the
    // last item.
    {
        let mut fake = fake.lock().unwrap();
        fake.nodes.retain(|n| n["id"] != "n3");
        fake.delta = Some((Vec::new(), vec!["n3".into()]));
        fake.cursor = 9;
    }
    let anchor = engine.current_anchor().await.unwrap();
    let changes = engine.enumerate_changes(&anchor).await.unwrap();
    assert_eq!(changes.deleted, ["n3"]);
    {
        let mut fake = fake.lock().unwrap();
        fake.nodes.retain(|n| n["id"] != "n2" && n["id"] != "c1");
        fake.delta = Some((Vec::new(), vec!["n2".into()]));
        fake.cursor = 10;
    }
    let changes = engine.enumerate_changes(&changes.anchor).await.unwrap();
    let mut deleted = changes.deleted.clone();
    deleted.sort();
    assert_eq!(deleted, ["n2", SHARED_FOLDER_ID]);
    let top = engine.enumerate_items("root", None).await.unwrap();
    assert_eq!(ids(&top.items), ["sales"]);

    // Dana stops sharing too: no items, no folder, after the whole tree once more.
    *credentials.items.lock().unwrap() = json!([]);
    let all = engine.enumerate_working_set(None).await.unwrap();
    assert_eq!(ids(&all.items), ["s1", "sales"]);
    let _ = std::fs::remove_dir_all(&dir);
}

#[cfg(unix)]
fn mode(path: &Path) -> u32 {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path).unwrap().permissions().mode() & 0o777
}

#[cfg(unix)]
#[tokio::test]
async fn a_workspace_folder_keeps_view_items_read_only_and_drops_unshared_ones() {
    let fake: Shared = Arc::default();
    let url = serve(fake.clone()).await;
    let items = setup(&mut fake.lock().unwrap());
    let credentials = Arc::new(Tokens {
        url,
        items: Mutex::new(items),
    });
    let dir = temp_dir("folder");
    let root = dir.join("Acme");
    std::fs::create_dir_all(&root).unwrap();
    let engine = engine(&Mirror::state_dir_for(&root), credentials.clone());
    let mirror = Mirror::with_rules(engine, &root, FolderRules::default()).unwrap();

    let report = mirror.sync_once().await.unwrap();
    assert!(report.errors.is_empty(), "{:?}", report.errors);
    let plan = root.join("Shared with you").join(PLAN);
    let csv = root.join("Shared with you/Rate card/q1.csv");
    assert_eq!(std::fs::read(&plan).unwrap(), b"# Plan");
    assert_eq!(std::fs::read(&csv).unwrap(), b"a,b");
    assert_eq!(mode(&plan) & 0o222, 0, "a file given to view is read only");
    assert_ne!(mode(&csv) & 0o200, 0, "a file given to edit is writable");
    assert_eq!(
        mode(&root.join("Shared with you/Brief")) & 0o222,
        0,
        "a folder given to view is read only"
    );
    assert_ne!(mode(&root.join("Shared with you")) & 0o200, 0);

    // Something new at the folder's top stays here; a change to a view item is put back and kept
    // beside it.
    std::fs::write(root.join("Shared with you/mine.md"), b"mine").unwrap();
    let mut permissions = std::fs::metadata(&plan).unwrap().permissions();
    std::os::unix::fs::PermissionsExt::set_mode(&mut permissions, 0o644);
    std::fs::set_permissions(&plan, permissions).unwrap();
    std::fs::write(&plan, b"# Changed here").unwrap();
    let report = mirror.sync_once().await.unwrap();
    assert!(
        report
            .skipped
            .iter()
            .any(|line| line.contains("/Shared with you/mine.md")),
        "{:?}",
        report.skipped
    );
    assert_eq!(std::fs::read(&plan).unwrap(), b"# Plan");
    assert!(
        std::fs::read_dir(root.join("Shared with you"))
            .unwrap()
            .flatten()
            .any(|entry| entry
                .file_name()
                .to_string_lossy()
                .contains("changed on Alex's Mac")),
        "the change is kept beside it"
    );
    assert!(
        fake.lock().unwrap().writes.is_empty(),
        "{:?}",
        fake.lock().unwrap().writes
    );

    // Everything is unshared: the items leave the folder.
    {
        let mut fake = fake.lock().unwrap();
        fake.nodes.truncate(2);
        fake.cursor = 8;
    }
    *credentials.items.lock().unwrap() = json!([]);
    let report = mirror.sync_once().await.unwrap();
    assert!(report.errors.is_empty(), "{:?}", report.errors);
    assert!(!plan.exists() && !csv.exists() && !root.join("Shared with you/Brief").exists());
    assert!(root.join("Sales/notes.md").exists());
    let _ = std::fs::remove_dir_all(&dir);
}
