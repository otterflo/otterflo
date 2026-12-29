//! `POST /v1/nodes/{nodeId}/undelete` (contracts/storage-api.yaml): brings back a deleted file or
//! folder, with what went with it and nothing that had gone before, as one `restore` in the change
//! log. Whoever can't bring it back gets what an unknown id gets.

mod common;

use std::collections::{BTreeMap, HashMap, HashSet};
use std::time::Duration;

use axum::body::Body;
use axum::http::{Method, StatusCode};
use common::*;
use otterflo_storage::model::Agent;
use otterflo_storage::{chunks, db};
use serde_json::{Value, json};
use uuid::Uuid;

const ALL: &[&str] = &["list", "read", "write"];
const VIEW: &[&str] = &["list", "read"];

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

/// A token for `user` with these roots and items. "u_dev" is who [`TestApp::token`] and move
/// tickets are for.
fn person(app: &TestApp, user: &str, roots: &[(Uuid, &[&str])], items: Vec<Value>) -> String {
    let mut spec = app.spec();
    spec.user_id = user.into();
    spec.name = match user {
        "u_dev" => "Alex Morgan",
        "u_sam" => "Sam Taylor",
        _ => "Dana Brooks",
    }
    .into();
    spec.roots = roots
        .iter()
        .map(|(root, actions)| {
            (
                root.to_string(),
                actions.iter().map(|a| a.to_string()).collect(),
            )
        })
        .collect();
    if !items.is_empty() {
        spec.items = Some(Value::Array(items));
    }
    app.signer.mint(&spec).unwrap()
}

fn item(node: Uuid, root: Uuid, actions: &[&str], name: &str) -> Value {
    json!({ "node": node, "root": root, "actions": actions, "as": name })
}

/// A person's own root ("Private"): a version-8 UUID, reached only by naming it.
async fn private_root(app: &TestApp) -> Uuid {
    let root = uuid::Builder::from_custom_bytes(*Uuid::new_v4().as_bytes()).into_uuid();
    let made = app
        .internal(
            Method::POST,
            &format!("/internal/v1/workspaces/{}/roots", app.workspace_id),
            json!({ "rootId": root, "name": "Private", "private": true }),
        )
        .await;
    assert_eq!(made.status, StatusCode::CREATED, "{}", made.text());
    root
}

async fn undelete(app: &TestApp, token: &str, node: Uuid) -> TestResponse {
    let uri = format!("/v1/nodes/{node}/undelete");
    app.send(Method::POST, &uri, Some(token), None, Body::empty())
        .await
}

/// Brings `node` back; the node.
async fn back(app: &TestApp, token: &str, node: Uuid) -> Value {
    let response = undelete(app, token, node).await;
    assert_eq!(response.status, StatusCode::CREATED, "{}", response.text());
    response.json()
}

async fn delete(app: &TestApp, token: &str, node: Uuid) {
    let uri = format!("/v1/nodes/{node}");
    let gone = app
        .send(Method::DELETE, &uri, Some(token), None, Body::empty())
        .await;
    assert_eq!(gone.status, StatusCode::NO_CONTENT, "{}", gone.text());
}

async fn folder(app: &TestApp, token: &str, parent: Uuid, name: &str) -> Uuid {
    id(&app.folder(token, parent, name).await["id"])
}

async fn file(app: &TestApp, token: &str, parent: Uuid, name: &str) -> Uuid {
    let words = format!("{name}\n");
    let made = app
        .upload(token, parent, name, None, words.as_bytes())
        .await;
    id(&made["node"]["id"])
}

async fn save(app: &TestApp, token: &str, node: Uuid, base: i64, data: Vec<u8>) -> TestResponse {
    let uri = format!("/v1/nodes/{node}/content?baseVersion={base}");
    app.send(Method::PUT, &uri, Some(token), None, data).await
}

/// Moves `node` out of `from`, into the folder `to` of the root `to_root`, as "u_dev".
async fn move_across(app: &TestApp, token: &str, node: Uuid, from: Uuid, to: Uuid, to_root: Uuid) {
    let ticket = app.ticket(node, from, to, to_root);
    let moved = app.move_node(token, node, to, Some(&ticket)).await;
    assert_eq!(moved.status, StatusCode::OK, "{}", moved.text());
}

/// Every path the token sees, sorted.
async fn paths(app: &TestApp, token: &str) -> Vec<String> {
    let tree = app.get("/v1/tree", token).await.json();
    let mut paths: Vec<String> = tree["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["path"].as_str().unwrap().to_string())
        .collect();
    paths.sort();
    paths
}

/// The last line of the change log, as the feed sends it.
async fn last_event(app: &TestApp) -> Value {
    let mut conn = app.db.pool.acquire().await.unwrap();
    let events = db::changes_after(&mut conn, app.workspace_id, 0, 100_000)
        .await
        .unwrap();
    serde_json::to_value(events.last().unwrap()).unwrap()
}

/// `n` files named `f<i>.md` in `folder`, straight into the tables.
async fn fill(app: &TestApp, folder: Uuid, n: i32) {
    sqlx::query(
        "WITH made AS ( \
             INSERT INTO storage.nodes (id, workspace_id, root_id, parent_id, kind, name, name_key, version, size, \
                 media_type, content_hash, created_at, updated_at, updated_by, change_seq) \
             SELECT gen_random_uuid(), p.workspace_id, p.root_id, p.id, 'file', 'f' || i || '.md', 'f' || i || '.md', \
                 1, 2, 'text/markdown', decode(repeat('00', 32), 'hex'), p.created_at, p.created_at, p.updated_by, \
                 p.change_seq \
             FROM storage.nodes p, generate_series(1, $2) AS i WHERE p.id = $1 \
             RETURNING id, workspace_id, content_hash, media_type, created_at, updated_by) \
         INSERT INTO storage.versions (node_id, workspace_id, version, size, content_hash, media_type, inline_data, \
             created_at, created_by) \
         SELECT id, workspace_id, 1, 2, content_hash, media_type, 'x\n'::bytea, created_at, updated_by FROM made",
    )
    .bind(folder)
    .bind(n)
    .execute(&app.db.pool)
    .await
    .unwrap();
}

// ---------------------------------------------------------------------------------------------
// What comes back
// ---------------------------------------------------------------------------------------------

/// The same file: its id, who wrote it last and when, its versions with their numbers, authors and
/// bytes, and the next save goes on from there. Its chunks were never swept, though nothing else
/// used them.
#[tokio::test]
async fn a_file_comes_back_as_it_was() {
    let app = TestApp::new().await;
    let alex = app.token();
    let root = app.root("Marketing").await;
    let sam = person(&app, "u_sam", &[(root, ALL)], vec![]);
    let first = random_bytes(1, 600_000);
    let mut second = first.clone();
    second.extend_from_slice(&random_bytes(2, 200_000));
    let made = app
        .upload(&sam, root, "reel.mov", Some("video/quicktime"), &first)
        .await;
    let reel = id(&made["node"]["id"]);
    for (base, bytes) in [(1, second.clone()), (2, b"short now".to_vec())] {
        let saved = save(&app, &sam, reel, base, bytes).await;
        assert_eq!(saved.status, StatusCode::OK, "{}", saved.text());
    }
    let rewound = app
        .json(
            Method::POST,
            &format!("/v1/nodes/{reel}/restore"),
            &sam,
            json!({ "version": 2, "baseVersion": 3 }),
        )
        .await;
    assert_eq!(rewound.status, StatusCode::OK, "{}", rewound.text());
    let before = app.get(&format!("/v1/nodes/{reel}"), &alex).await.json();
    let versions = app.get(&format!("/v1/nodes/{reel}/versions"), &alex).await;
    let usage = format!("/internal/v1/workspaces/{}/usage", app.workspace_id);
    let counted = app.internal(Method::GET, &usage, Value::Null).await.json();

    delete(&app, &sam, reel).await;
    assert_eq!(paths(&app, &alex).await, ["/Marketing"]);
    let gone = app.internal(Method::GET, &usage, Value::Null).await.json();
    assert_eq!((&gone["bytes"], &gone["files"]), (&json!(0), &json!(0)));
    // The sweep, with no grace at all: every one of its chunks stays.
    let objects: otterflo_storage::objects::Objects = app.watched.clone();
    for _ in 0..2 {
        let swept = chunks::sweep(&app.db.pool, &objects, Duration::ZERO).await;
        assert_eq!(swept.unwrap(), 0);
    }

    let came = back(&app, &alex, reel).await;
    // As it was, field by field: Sam wrote it, whoever deleted it or brought it back.
    assert_eq!(came, before);
    assert_eq!(came["path"], "/Marketing/reel.mov");
    assert_eq!(came["version"], 4);
    assert_eq!(came["updatedBy"]["userId"], "u_sam");
    assert_eq!(
        app.get(&format!("/v1/nodes/{reel}"), &alex).await.json(),
        came
    );
    // The same history, line by line, and every version's bytes.
    let after = app.get(&format!("/v1/nodes/{reel}/versions"), &alex).await;
    assert_eq!(after.json(), versions.json());
    assert_eq!(after.json()["versions"][0]["restoredFrom"], 2);
    let content = format!("/v1/nodes/{reel}/content");
    for (version, bytes) in [
        (1, &first[..]),
        (2, &second[..]),
        (3, &b"short now"[..]),
        (4, &second[..]),
    ] {
        let read = app
            .get(&format!("{content}?version={version}"), &alex)
            .await;
        assert_eq!(read.status, StatusCode::OK, "{}", read.text());
        assert!(read.body == bytes, "version {version}");
    }
    assert_eq!(
        app.internal(Method::GET, &usage, Value::Null).await.json(),
        counted
    );

    // One line in the log, which says who brought it back: a restore of the version it had.
    let line = last_event(&app).await;
    assert_eq!(line["kind"], "restore");
    assert_eq!(line["nodeId"], json!(reel));
    assert_eq!(line["nodeKind"], "file");
    assert_eq!(line["version"], 4);
    assert_eq!(line["size"], second.len());
    assert_eq!(line["path"], "/Marketing/reel.mov");
    assert_eq!(line["fromRootId"], Value::Null);
    assert_eq!(line["by"]["userId"], "u_dev");
    assert!(line["at"].as_str().unwrap() > came["updatedAt"].as_str().unwrap());
    let journal = app.journal().await;
    let kinds: Vec<&str> = journal.iter().map(|(_, kind)| kind.as_str()).collect();
    assert_eq!(
        kinds,
        [
            "create", "create", "update", "update", "restore", "delete", "restore"
        ]
    );
    assert_eq!(
        journal.iter().map(|(seq, _)| *seq).collect::<Vec<_>>(),
        (1..=7).collect::<Vec<i64>>()
    );

    // The numbers go on, from whoever still had the last version.
    let next = save(&app, &sam, reel, 4, b"five".to_vec()).await;
    assert_eq!(next.status, StatusCode::OK, "{}", next.text());
    assert_eq!(next.json()["version"]["version"], 5);
    // It's here now, so there's nothing to bring back.
    let again = undelete(&app, &alex, reel).await;
    assert_eq!(again.status, StatusCode::NOT_FOUND);
    assert_eq!(app.journal().await.len(), 8);
}

/// Only what went in the same change returns, also when the folder it was in moved to another
/// team folder since (which renumbers what was deleted in it). What had gone earlier can still be
/// brought back, one by one.
#[tokio::test]
async fn a_folder_comes_back_with_what_went_with_it_and_nothing_more() {
    for moved in [false, true] {
        let app = TestApp::new().await;
        let alex = app.token();
        let marketing = app.root("Marketing").await;
        let sales = app.root("Sales").await;
        let sam = person(&app, "u_sam", &[(marketing, ALL), (sales, ALL)], vec![]);
        let q1 = folder(&app, &alex, marketing, "Q1").await;
        let launch = folder(&app, &alex, q1, "Launch").await;
        let plan = file(&app, &alex, launch, "plan.md").await;
        assert_eq!(
            save(&app, &sam, plan, 1, b"two\n".to_vec()).await.status,
            StatusCode::OK
        );
        let drafts = folder(&app, &alex, launch, "Drafts").await;
        let one = file(&app, &alex, drafts, "one.md").await;
        let old = file(&app, &alex, drafts, "old.md").await;
        let archive = folder(&app, &alex, launch, "Archive").await;
        let kept = file(&app, &alex, archive, "kept.md").await;
        let earlier = file(&app, &alex, archive, "earlier.md").await;

        delete(&app, &sam, old).await;
        delete(&app, &sam, earlier).await;
        delete(&app, &sam, archive).await;
        delete(&app, &sam, launch).await;
        let base = if moved {
            move_across(&app, &alex, q1, marketing, sales, sales).await;
            "/Sales/Q1"
        } else {
            "/Marketing/Q1"
        };
        let see = async |under: &str| -> Vec<String> {
            paths(&app, &alex)
                .await
                .into_iter()
                .filter_map(|path| path.strip_prefix(under).map(String::from))
                .collect()
        };
        assert_eq!(see(base).await, [""]);

        let lines = app.journal().await.len();
        let came = back(&app, &alex, launch).await;
        assert_eq!(came["path"], format!("{base}/Launch"));
        assert_eq!(came["version"], Value::Null);
        assert_eq!(
            see(&format!("{base}/Launch")).await,
            ["", "/Drafts", "/Drafts/one.md", "/plan.md"]
        );
        // One line, for the folder itself.
        assert_eq!(app.journal().await.len(), lines + 1);
        let line = last_event(&app).await;
        assert_eq!(line["kind"], "restore");
        assert_eq!(line["nodeId"], json!(launch));
        assert_eq!(line["nodeKind"], "folder");
        assert_eq!(line["version"], Value::Null);
        assert_eq!(line["rootId"], json!(if moved { sales } else { marketing }));
        assert_eq!(line["path"], format!("{base}/Launch"));

        // What was inside keeps the author and time of its last version: nobody edited it today.
        for (node, user) in [(plan, "u_sam"), (one, "u_dev")] {
            let now = app.get(&format!("/v1/nodes/{node}"), &alex).await.json();
            let versions = app.get(&format!("/v1/nodes/{node}/versions"), &alex).await;
            let newest = versions.json()["versions"][0].clone();
            assert_eq!(now["updatedBy"]["userId"], user);
            assert_eq!(now["updatedBy"], newest["createdBy"]);
            assert_eq!(now["updatedAt"], newest["createdAt"]);
            assert_eq!(now["version"], newest["version"]);
        }
        // A folder has no version to say so: it was last touched now.
        let inner = app.get(&format!("/v1/nodes/{drafts}"), &alex).await.json();
        assert_eq!(inner["updatedAt"], came["updatedAt"]);
        assert_eq!(inner["updatedBy"], came["updatedBy"]);

        // What had been deleted before is still deleted, and comes back on its own.
        for node in [old, archive, kept, earlier] {
            let there = app.get(&format!("/v1/nodes/{node}"), &alex).await;
            assert_eq!(there.status, StatusCode::NOT_FOUND);
        }
        back(&app, &alex, old).await;
        back(&app, &alex, archive).await;
        let whole = [
            "",
            "/Archive",
            "/Archive/kept.md",
            "/Drafts",
            "/Drafts/old.md",
            "/Drafts/one.md",
            "/plan.md",
        ];
        assert_eq!(see(&format!("{base}/Launch")).await, whole);
        // Deleted and brought back once more: all of that, and still not the one before.
        delete(&app, &sam, launch).await;
        back(&app, &alex, launch).await;
        assert_eq!(see(&format!("{base}/Launch")).await, whole);
        back(&app, &alex, earlier).await;
    }
}

/// A taken name gets a number before its ending, as a new file's does in the web app
/// (`nextFreeName`).
#[tokio::test]
async fn a_name_taken_since_gets_a_number() {
    let app = TestApp::new().await;
    let alex = app.token();
    let root = app.root("Marketing").await;
    let long = format!("{}.md", "é".repeat(126));
    assert_eq!(long.len(), 255);
    for (at, (name, taken, comes)) in [
        ("plan.md", &["plan.md"][..], "plan 2.md"),
        // Compared as names are: whatever the case or the spelling of an accent.
        ("Plan.md", &["PLAN.MD", "plan 2.md"], "Plan 3.md"),
        ("Café.md", &["cafe\u{301}.md"], "Café 2.md"),
        ("a.tar.gz", &["a.tar.gz"], "a.tar 2.gz"),
        ("README", &["readme"], "README 2"),
        (".env", &[".env"], ".env 2"),
        ("plan 2.md", &["plan 2.md"], "plan 2 2.md"),
        ("free.md", &["free 2.md"], "free.md"),
        // Cut, so the name still fits, and never inside a character.
        (&long, &[&long], &format!("{} 2.md", "é".repeat(125))),
    ]
    .into_iter()
    .enumerate()
    {
        let place = folder(&app, &alex, root, &format!("{at}")).await;
        let node = file(&app, &alex, place, name).await;
        delete(&app, &alex, node).await;
        for other in taken {
            file(&app, &alex, place, other).await;
        }
        let came = back(&app, &alex, node).await;
        assert_eq!(came["name"], comes, "{name} beside {taken:?}");
        assert_eq!(came["path"], format!("/Marketing/{at}/{comes}"));
        assert_eq!(last_event(&app).await["name"], comes);
        let path = encode(&format!("/Marketing/{at}/{comes}"));
        let found = app.get(&format!("/v1/resolve?path={path}"), &alex).await;
        assert_eq!(found.json()["id"], json!(node));
    }

    // A folder too, by the same rule: what its ending says it is, it stays.
    let hero = folder(&app, &alex, root, "Hero.design").await;
    let inside = file(&app, &alex, hero, "design.json").await;
    delete(&app, &alex, hero).await;
    folder(&app, &alex, root, "Hero.design").await;
    file(&app, &alex, root, "Hero 2.design").await;
    let came = back(&app, &alex, hero).await;
    assert_eq!(came["name"], "Hero 3.design");
    let design = app.get(&format!("/v1/nodes/{inside}"), &alex).await.json();
    assert_eq!(design["path"], "/Marketing/Hero 3.design/design.json");

    // However many are taken.
    let crowd = folder(&app, &alex, root, "Crowd").await;
    let last = file(&app, &alex, crowd, "f.md").await;
    delete(&app, &alex, last).await;
    file(&app, &alex, crowd, "f.md").await;
    sqlx::query(
        "INSERT INTO storage.nodes (id, workspace_id, root_id, parent_id, kind, name, name_key, created_at, \
             updated_at, updated_by, change_seq) \
         SELECT gen_random_uuid(), workspace_id, root_id, id, 'folder', 'f ' || i || '.md', 'f ' || i || '.md', \
             created_at, created_at, updated_by, change_seq \
         FROM storage.nodes, generate_series(2, 250) AS i WHERE id = $1",
    )
    .bind(crowd)
    .execute(&app.db.pool)
    .await
    .unwrap();
    assert_eq!(back(&app, &alex, last).await["name"], "f 251.md");
}

// ---------------------------------------------------------------------------------------------
// Where it goes back to
// ---------------------------------------------------------------------------------------------

/// It goes back into the folder it was in, wherever that is now, and nowhere else.
#[tokio::test]
async fn it_goes_back_into_the_folder_it_was_in() {
    let app = TestApp::new().await;
    let alex = app.token();
    let marketing = app.root("Marketing").await;
    let sales = app.root("Sales").await;
    let work = folder(&app, &alex, marketing, "Work").await;
    let launch = folder(&app, &alex, work, "Launch").await;
    let plan = file(&app, &alex, launch, "plan.md").await;

    // The folder went later: say so, and don't put the file anywhere else, not even into a new
    // folder of that name.
    delete(&app, &alex, plan).await;
    delete(&app, &alex, launch).await;
    folder(&app, &alex, work, "Launch").await;
    let journal = app.journal().await;
    let refused = undelete(&app, &alex, plan).await;
    assert_eq!(refused.status, StatusCode::CONFLICT, "{}", refused.text());
    assert_eq!(
        refused.json(),
        json!({ "error": {
            "code": "parent_gone",
            "message": "The folder it was in is deleted too. Bring that folder back first."
        } })
    );
    // However far up the folder that's gone is.
    delete(&app, &alex, work).await;
    for node in [plan, launch] {
        assert_eq!(
            undelete(&app, &alex, node).await.error_code(),
            "parent_gone"
        );
    }
    assert_eq!(app.journal().await.len(), journal.len() + 1);

    // From the top down, everything comes back.
    back(&app, &alex, work).await;
    let came = back(&app, &alex, launch).await;
    assert_eq!(came["path"], "/Marketing/Work/Launch 2");
    let came = back(&app, &alex, plan).await;
    assert_eq!(came["path"], "/Marketing/Work/Launch 2/plan.md");

    // The folder was renamed and moved: inside its team folder, then into another one.
    delete(&app, &alex, plan).await;
    let moved = app
        .json(
            Method::PATCH,
            &format!("/v1/nodes/{launch}"),
            &alex,
            json!({ "name": "Spring", "parentId": marketing }),
        )
        .await;
    assert_eq!(moved.status, StatusCode::OK, "{}", moved.text());
    let came = back(&app, &alex, plan).await;
    assert_eq!(came["path"], "/Marketing/Spring/plan.md");
    delete(&app, &alex, plan).await;
    move_across(&app, &alex, launch, marketing, sales, sales).await;
    let came = back(&app, &alex, plan).await;
    assert_eq!(came["path"], "/Sales/Spring/plan.md");
    assert_eq!(came["rootId"], json!(sales));
    assert_eq!(last_event(&app).await["rootId"], json!(sales));

    // A team folder that was archived is gone too.
    delete(&app, &alex, plan).await;
    let archived = app
        .internal(
            Method::DELETE,
            &format!("/internal/v1/workspaces/{}/roots/{sales}", app.workspace_id),
            Value::Null,
        )
        .await;
    assert_eq!(
        archived.status,
        StatusCode::NO_CONTENT,
        "{}",
        archived.text()
    );
    for node in [plan, launch] {
        assert_eq!(
            undelete(&app, &alex, node).await.error_code(),
            "parent_gone"
        );
    }
}

/// Git owns what is inside a repository's folder, so nothing is brought back into one.
#[tokio::test]
async fn nothing_comes_back_into_a_repo_folder() {
    let app = TestApp::new().await;
    let alex = app.token();
    let root = app.root("Engineering").await;
    let web = folder(&app, &alex, root, "web").await;
    let src = folder(&app, &alex, web, "src").await;
    let readme = file(&app, &alex, web, "README.md").await;
    let deep = file(&app, &alex, src, "main.ts").await;
    let beside = file(&app, &alex, root, "beside.md").await;
    for node in [readme, deep, src, beside] {
        delete(&app, &alex, node).await;
    }
    let mark = format!(
        "/internal/v1/workspaces/{}/repo-folders/{web}",
        app.workspace_id
    );
    let marked = app
        .internal(Method::PUT, &mark, json!({ "repo": "acme/web" }))
        .await;
    assert_eq!(marked.status, StatusCode::OK, "{}", marked.text());

    let journal = app.journal().await;
    for node in [readme, src] {
        let refused = undelete(&app, &alex, node).await;
        assert_eq!(refused.status, StatusCode::CONFLICT, "{}", refused.text());
        // The very answer making a file there gets.
        let made = app.upload_raw(&alex, web, "new.md", None, b"x").await;
        assert_eq!(refused.json(), made.json());
        assert_eq!(refused.json()["error"]["code"], "repo_folder");
        assert_eq!(refused.json()["error"]["repo"], "acme/web");
        assert_eq!(refused.json()["error"]["path"], "/Engineering/web");
    }
    // Whoever can't write there isn't told about the repo.
    let reader = person(&app, "u_sam", &[(root, VIEW)], vec![]);
    assert_eq!(
        undelete(&app, &reader, readme).await.error_code(),
        "not_found"
    );
    assert_eq!(app.journal().await, journal);

    // Beside it is as ever, and so is the folder once the repo is gone.
    back(&app, &alex, beside).await;
    app.internal(Method::DELETE, &mark, Value::Null).await;
    back(&app, &alex, readme).await;
    back(&app, &alex, src).await;
}

// ---------------------------------------------------------------------------------------------
// Who may
// ---------------------------------------------------------------------------------------------

/// Whoever may not write where it was gets the answer an unknown id gets, byte for byte: for the
/// file, a folder, something whose folder went too, and with a folder moved into someone's Private.
#[tokio::test]
async fn whoever_cannot_write_there_never_learns_it_was_there() {
    let app = TestApp::new().await;
    let alex = app.token();
    let marketing = app.root("Marketing").await;
    let sales = app.root("Sales").await;
    let mine = private_root(&app).await;
    let owner = person(&app, "u_dev", &[(marketing, ALL), (mine, ALL)], vec![]);
    let work = folder(&app, &alex, marketing, "Work").await;
    let plan = file(&app, &alex, work, "plan.md").await;
    let drafts = folder(&app, &alex, work, "Drafts").await;
    let inside = file(&app, &alex, drafts, "inside.md").await;
    let live = file(&app, &alex, work, "live.md").await;
    // One of Alex's own, shared with Dana to edit, and one beside it.
    let shared = file(&app, &owner, mine, "Rates.md").await;
    let beside = file(&app, &owner, mine, "Diary.md").await;
    for node in [plan, drafts, shared, beside] {
        delete(&app, &owner, node).await;
    }
    let deleted = [plan, drafts, inside, shared, beside];

    // Another workspace of the same service, with every action there.
    let elsewhere = Uuid::new_v4();
    let made = app
        .internal(
            Method::POST,
            "/internal/v1/workspaces",
            json!({ "workspaceId": elsewhere, "name": "Contoso" }),
        )
        .await;
    assert_eq!(made.status, StatusCode::CREATED);
    let mut stranger = app.spec();
    stranger.workspace_id = elsewhere;
    let stranger = app.signer.mint(&stranger).unwrap();

    let sam = |roots: &[(Uuid, &[&str])]| person(&app, "u_sam", roots, vec![]);
    let dana = |actions, node| {
        let items = vec![item(node, mine, actions, "Shared")];
        person(&app, "u_dana", &[], items)
    };
    let nobody = [
        ("reads the team folder", sam(&[(marketing, VIEW)])),
        ("only lists it", sam(&[(marketing, &["list"])])),
        ("writes in another", sam(&[(sales, ALL)])),
        ("is in none", sam(&[])),
        ("is in another workspace", stranger),
        ("had the file shared to edit", dana(ALL, shared)),
        ("had the file shared to view", dana(VIEW, shared)),
    ];
    let same_as_unknown = async |who: &str, token: &str, nodes: &[Uuid]| {
        let unknown = undelete(&app, token, Uuid::new_v4()).await;
        assert_eq!(unknown.status, StatusCode::NOT_FOUND);
        assert_eq!(
            unknown.json(),
            json!({ "error": { "code": "not_found", "message": "Node not found" } })
        );
        for node in nodes {
            let refused = undelete(&app, token, *node).await;
            assert_eq!(refused.status, unknown.status, "who {who}");
            assert_eq!(refused.body, unknown.body, "who {who}");
            assert_eq!(refused.headers, unknown.headers, "who {who}");
        }
    };
    let journal = app.journal().await;
    let before = paths(&app, &alex).await;
    for (who, token) in &nobody {
        same_as_unknown(who, token, &deleted).await;
        // And nothing about what is there: a live file, a team folder.
        same_as_unknown(who, token, &[live, marketing, mine]).await;
    }
    // An admin is in every team folder, and in nobody's own files.
    let mut admin = app.spec();
    admin.user_id = "u_sam".into();
    let admin = app.signer.mint(&admin).unwrap();
    same_as_unknown("is an admin", &admin, &[shared, beside, mine]).await;
    // For someone who may write there, what isn't deleted is an unknown id as well.
    same_as_unknown("may write there", &alex, &[live, work, marketing]).await;

    // The folder moves into Alex's Private: the others who could write there no longer can.
    let writer = sam(&[(marketing, ALL)]);
    move_across(&app, &owner, work, marketing, mine, mine).await;
    same_as_unknown("wrote where it was", &writer, &[plan, drafts, inside]).await;
    same_as_unknown("is an admin", &admin, &[plan, drafts, inside]).await;
    let unchanged: Vec<String> = before
        .into_iter()
        .filter(|path| !path.starts_with("/Marketing/Work"))
        .collect();
    assert_eq!(paths(&app, &alex).await, unchanged);
    assert_eq!(app.journal().await.len(), journal.len() + 1);
    // Alex still can.
    let came = back(&app, &owner, plan).await;
    assert_eq!(came["path"], "/Private/Work/plan.md");
    same_as_unknown("wrote where it was", &writer, &[plan]).await;

    // Not an id, or nobody at all: as on every other route.
    let malformed = app
        .send(
            Method::POST,
            "/v1/nodes/plan/undelete",
            Some(&alex),
            None,
            Body::empty(),
        )
        .await;
    assert_eq!(malformed.status, StatusCode::BAD_REQUEST);
    let uri = format!("/v1/nodes/{drafts}/undelete");
    let anonymous = app
        .send(Method::POST, &uri, None, None, Body::empty())
        .await;
    assert_eq!(anonymous.status, StatusCode::UNAUTHORIZED);
}

/// A folder takes what was deleted in it along when it moves to another team folder, and it can be
/// shared after something in it was deleted. Being able to write there now isn't enough then: only
/// someone who can read the team folder it was deleted in, or who deleted it, brings it back.
#[tokio::test]
async fn what_went_before_someone_could_look_stays_unknown_to_them() {
    let app = TestApp::new().await;
    let marketing = app.root("Marketing").await;
    let sales = app.root("Sales").await;
    let mine = private_root(&app).await;
    let alex = person(
        &app,
        "u_dev",
        &[(mine, ALL), (marketing, ALL), (sales, ALL)],
        vec![],
    );
    let sam = person(&app, "u_sam", &[(marketing, ALL), (sales, ALL)], vec![]);
    let refused = async |token: &str, node: Uuid| {
        let unknown = undelete(&app, token, Uuid::new_v4()).await;
        let answer = undelete(&app, token, node).await;
        assert_eq!(answer.status, StatusCode::NOT_FOUND, "{}", answer.text());
        assert_eq!(answer.body, unknown.body);
    };
    // Every id that ever went in what the token lists is in `removed`, from the first cursor on.
    let knows_id = async |token: &str, node: Uuid| {
        let tree = app.get("/v1/tree?since=0", token).await.json();
        tree["removed"].as_array().unwrap().contains(&json!(node))
    };

    // Alex clears out a folder in Private, then moves it to Marketing.
    let launch = folder(&app, &alex, mine, "Launch").await;
    let notes = file(&app, &alex, launch, "notes.md").await;
    let salary = file(&app, &alex, launch, "salary.md").await;
    let old = folder(&app, &alex, launch, "Old").await;
    let offer = file(&app, &alex, old, "offer.md").await;
    delete(&app, &alex, salary).await;
    delete(&app, &alex, old).await;
    move_across(&app, &alex, launch, mine, marketing, marketing).await;
    for node in [salary, old, offer] {
        assert!(knows_id(&sam, node).await);
        refused(&sam, node).await;
    }
    // Nor after one more move, between folders Sam is in.
    move_across(&app, &alex, launch, marketing, sales, sales).await;
    for node in [salary, old, offer] {
        refused(&sam, node).await;
    }
    // Alex can: it goes where the folder is now. From then on it is a file of the team's.
    let came = back(&app, &alex, salary).await;
    assert_eq!(came["path"], "/Sales/Launch/salary.md");
    delete(&app, &alex, salary).await;
    back(&app, &sam, salary).await;
    assert_eq!(
        undelete(&app, &alex, offer).await.error_code(),
        "parent_gone"
    );

    // Between team folders: whoever could read it there may bring it back here. However much has
    // changed since: one went 1,000 changes before the move, one 1,001, one 2,502.
    let mut late = Vec::new();
    for name in ["a.md", "b.md", "c.md"] {
        late.push(file(&app, &alex, launch, name).await);
    }
    for (node, changes_after) in late.iter().zip([1_500, 0, 999]) {
        delete(&app, &alex, *node).await;
        sqlx::query("UPDATE storage.workspaces SET last_seq = last_seq + $1")
            .bind(changes_after)
            .execute(&app.db.pool)
            .await
            .unwrap();
    }
    move_across(&app, &alex, launch, sales, marketing, marketing).await;
    let went: Vec<i64> = sqlx::query_scalar(
        "SELECT (SELECT max(seq) FROM storage.changes) - seq FROM storage.changes \
         WHERE node_id = ANY($1) AND kind = 'delete' ORDER BY seq DESC",
    )
    .bind(&late)
    .fetch_all(&app.db.pool)
    .await
    .unwrap();
    assert_eq!(went, [1_000, 1_001, 2_502]);
    let read = person(&app, "u_dana", &[(sales, VIEW), (marketing, ALL)], vec![]);
    for node in late {
        refused(&person(&app, "u_dana", &[(marketing, ALL)], vec![]), node).await;
        back(&app, &read, node).await;
    }

    // A folder of Alex's own shared with Dana to edit, after something in it was deleted. The
    // service doesn't know since when it is shared, so Dana brings back what Dana deleted.
    let pitch = folder(&app, &alex, mine, "Pitch").await;
    let secret = file(&app, &alex, pitch, "secret.md").await;
    let deck = file(&app, &alex, pitch, "deck.md").await;
    let slides = file(&app, &alex, pitch, "slides.md").await;
    delete(&app, &alex, secret).await;
    let dana = |actions| {
        let items = vec![item(pitch, mine, actions, "Pitch")];
        person(&app, "u_dana", &[], items)
    };
    assert!(knows_id(&dana(ALL), secret).await);
    refused(&dana(ALL), secret).await;
    delete(&app, &dana(ALL), deck).await;
    delete(&app, &alex, slides).await;
    refused(&dana(ALL), slides).await;
    // Not once it is shared to view only, or not at all.
    refused(&dana(VIEW), deck).await;
    refused(&person(&app, "u_dana", &[(marketing, ALL)], vec![]), deck).await;
    let came = back(&app, &dana(ALL), deck).await;
    assert_eq!(came["path"], "/Shared with you/Pitch/deck.md");
    // The change log has its real path, for those who see the folder it is in.
    assert_eq!(last_event(&app).await["path"], "/Private/Pitch/deck.md");
    // The folder itself went: nothing reaches into it, though Dana knew the file.
    delete(&app, &dana(ALL), deck).await;
    delete(&app, &alex, pitch).await;
    refused(&dana(ALL), deck).await;
    refused(&dana(ALL), pitch).await;
    // Brought back, it is shared as before.
    back(&app, &alex, pitch).await;
    back(&app, &dana(ALL), deck).await;
    assert_eq!(
        paths(&app, &dana(VIEW)).await,
        ["/Shared with you/Pitch", "/Shared with you/Pitch/deck.md"]
    );
    assert_eq!(
        app.get(&format!("/v1/nodes/{notes}"), &sam).await.json()["path"],
        "/Marketing/Launch/notes.md"
    );
}

/// Seeing names isn't enough to get a file's words, and an agent reaches no further than its own
/// token: what its person deleted where it was never let in stays unknown to it, wherever the
/// folder is now. What it deleted itself it can bring back.
#[tokio::test]
async fn an_agent_or_a_reader_of_names_gets_no_more_than_they_had() {
    let app = TestApp::new().await;
    let marketing = app.root("Marketing").await;
    let sales = app.root("Sales").await;
    let mine = private_root(&app).await;
    let everywhere: &[(Uuid, &[&str])] = &[(mine, ALL), (marketing, ALL), (sales, ALL)];
    let alex = person(&app, "u_dev", everywhere, vec![]);
    let agent = |user: &str, agent: &str, roots: &[(Uuid, &[&str])], items: Vec<Value>| {
        let mut spec = app.spec();
        spec.user_id = user.into();
        spec.agent = Some(Agent {
            id: agent.into(),
            name: agent.into(),
        });
        spec.roots = roots
            .iter()
            .map(|(root, actions)| {
                let actions = actions.iter().map(|a| a.to_string());
                (root.to_string(), actions.collect())
            })
            .collect();
        spec.items = (!items.is_empty()).then_some(Value::Array(items));
        app.signer.mint(&spec).unwrap()
    };
    let refused = async |token: &str, node: Uuid| {
        let unknown = undelete(&app, token, Uuid::new_v4()).await;
        let answer = undelete(&app, token, node).await;
        assert_eq!(answer.status, StatusCode::NOT_FOUND, "{}", answer.text());
        assert_eq!(answer.body, unknown.body);
    };

    // Alex clears out a folder in Private, then moves it to Marketing.
    let launch = folder(&app, &alex, mine, "Launch").await;
    let salary = file(&app, &alex, launch, "salary.md").await;
    delete(&app, &alex, salary).await;
    move_across(&app, &alex, launch, mine, marketing, marketing).await;
    let outside = agent("u_dev", "scout", &[(marketing, ALL)], vec![]);
    refused(&outside, salary).await;
    // One that was let into Private could read it there.
    let let_in = agent("u_dev", "scout", &[(mine, VIEW), (marketing, ALL)], vec![]);
    back(&app, &let_in, salary).await;

    // Sam sees the names in Sales, and reads and writes in Marketing.
    delete(&app, &alex, salary).await;
    let sam = |sales_actions| {
        let roots: &[(Uuid, &[&str])] = &[(sales, sales_actions), (marketing, ALL)];
        person(&app, "u_sam", roots, vec![])
    };
    let rates = folder(&app, &alex, sales, "Rates").await;
    let draft = file(&app, &alex, rates, "draft.md").await;
    delete(&app, &alex, draft).await;
    move_across(&app, &alex, rates, sales, marketing, marketing).await;
    refused(&sam(&["list"]), draft).await;
    back(&app, &sam(VIEW), draft).await;

    // In a folder shared with Dana, her agent brings back what it deleted itself, not what Dana
    // did: that is Dana's to do.
    let pitch = folder(&app, &alex, mine, "Pitch").await;
    let deck = file(&app, &alex, pitch, "deck.md").await;
    let slides = file(&app, &alex, pitch, "slides.md").await;
    let shared = || vec![item(pitch, mine, ALL, "Pitch")];
    let dana = person(&app, "u_dana", &[], shared());
    let scout = agent("u_dana", "scout", &[], shared());
    delete(&app, &scout, deck).await;
    refused(&agent("u_dana", "another", &[], shared()), deck).await;
    refused(&agent("u_sam", "scout", &[], shared()), deck).await;
    back(&app, &scout, deck).await;
    delete(&app, &dana, slides).await;
    refused(&scout, slides).await;
    back(&app, &dana, slides).await;
    delete(&app, &scout, deck).await;
    back(&app, &dana, deck).await;

    // Every API key has one id, and every run of an agent too: another key, or another run, is
    // another agent here.
    let acting = |id: &str, name: &str, run_id: Option<Uuid>| {
        let mut spec = app.spec();
        spec.user_id = "u_dana".into();
        (spec.agent, spec.run_id) = (
            Some(Agent {
                id: id.into(),
                name: name.into(),
            }),
            run_id,
        );
        spec.roots.clear();
        spec.items = Some(Value::Array(shared()));
        app.signer.mint(&spec).unwrap()
    };
    let (first, second) = (Some(Uuid::new_v4()), Some(Uuid::new_v4()));
    for (one, other) in [
        (
            acting("api-key", "Backups", None),
            acting("api-key", "Reports", None),
        ),
        (
            acting("scout", "Scout", first),
            acting("scout", "Scout", second),
        ),
        (
            acting("scout", "Scout", None),
            acting("scout", "Scout", first),
        ),
    ] {
        delete(&app, &one, deck).await;
        refused(&other, deck).await;
        back(&app, &one, deck).await;
    }
}

// ---------------------------------------------------------------------------------------------
// At the same moment
// ---------------------------------------------------------------------------------------------

/// Any number of calls at once give one file, and a file made with that name in the same moment
/// loses nothing either.
#[tokio::test]
async fn calls_at_the_same_moment_give_one_file() {
    let app = TestApp::new().await;
    let alex = app.token();
    let root = app.root("Marketing").await;
    let first = file(&app, &alex, root, "plan.md").await;
    delete(&app, &alex, first).await;
    let lines = app.journal().await.len();
    let calls = (0..8).map(|_| undelete(&app, &alex, first));
    let mut answers: Vec<u16> = futures::future::join_all(calls)
        .await
        .iter()
        .map(|answer| answer.status.as_u16())
        .collect();
    answers.sort();
    assert_eq!(answers, [201, 404, 404, 404, 404, 404, 404, 404]);
    assert_eq!(app.journal().await.len(), lines + 1);
    assert_eq!(
        paths(&app, &alex).await,
        ["/Marketing", "/Marketing/plan.md"]
    );

    // Two deleted files of one name, and new ones of that name, all at once.
    delete(&app, &alex, first).await;
    let second = file(&app, &alex, root, "plan.md").await;
    delete(&app, &alex, second).await;
    let (a, b, made, c, d) = tokio::join!(
        undelete(&app, &alex, first),
        undelete(&app, &alex, second),
        app.upload_raw(&alex, root, "Plan.md", None, b"new"),
        undelete(&app, &alex, first),
        undelete(&app, &alex, second),
    );
    let came = [&a, &b, &c, &d]
        .iter()
        .filter(|answer| answer.status == StatusCode::CREATED)
        .count();
    assert_eq!(came, 2);
    let new = match made.status {
        StatusCode::CREATED => 1,
        _ => {
            assert_eq!(made.error_code(), "name_taken");
            0
        }
    };
    let names = paths(&app, &alex).await;
    assert_eq!(names.len(), 1 + 2 + new, "{names:?}");
    let journal = app.journal().await;
    assert_eq!(
        journal.iter().map(|(seq, _)| *seq).collect::<Vec<_>>(),
        (1..=journal.len() as i64).collect::<Vec<_>>()
    );

    // The folder goes, or moves, in the moment its file comes back: one after the other, either way.
    let work = folder(&app, &alex, root, "Work").await;
    let inside = file(&app, &alex, work, "inside.md").await;
    delete(&app, &alex, inside).await;
    let uri = format!("/v1/nodes/{work}");
    let (came, gone) = tokio::join!(
        undelete(&app, &alex, inside),
        app.send(Method::DELETE, &uri, Some(&alex), None, Body::empty()),
    );
    assert_eq!(gone.status, StatusCode::NO_CONTENT);
    if came.status != StatusCode::CREATED {
        assert_eq!(came.error_code(), "parent_gone");
    }
    let left = paths(&app, &alex).await;
    assert!(!left.iter().any(|path| path.contains("Work")), "{left:?}");
}

// ---------------------------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------------------------

#[tokio::test]
async fn at_most_2000_files_come_back_at_once() {
    let app = TestApp::new().await;
    let alex = app.token();
    let root = app.root("Marketing").await;
    let big = folder(&app, &alex, root, "Photos").await;
    let inner = folder(&app, &alex, big, "More").await;
    fill(&app, big, 1_500).await;
    fill(&app, inner, 500).await;
    delete(&app, &alex, big).await;
    back(&app, &alex, big).await;
    // The two folders, the team folder and 2,000 files.
    assert_eq!(paths(&app, &alex).await.len(), 2_003);

    file(&app, &alex, inner, "one more.md").await;
    delete(&app, &alex, big).await;
    let journal = app.journal().await;
    let refused = undelete(&app, &alex, big).await;
    assert_eq!(refused.status, StatusCode::CONFLICT, "{}", refused.text());
    assert_eq!(
        refused.json(),
        json!({ "error": {
            "code": "too_large",
            "message": "That folder held more than 2,000 files, too many to bring back at once."
        } })
    );
    assert_eq!(app.journal().await, journal);
    assert_eq!(paths(&app, &alex).await, ["/Marketing"]);
}

/// A workspace at its storage limit can still bring its files back: what it deleted never stopped
/// counting, so nothing is added, as with a commit of chunks that are already stored.
#[tokio::test]
async fn a_full_workspace_can_bring_its_files_back() {
    let app = TestApp::with(Options {
        storage_limit: Some(200_000),
        ..Options::default()
    })
    .await;
    let alex = app.token();
    let root = app.root("Marketing").await;
    let work = folder(&app, &alex, root, "Work").await;
    let photo = random_bytes(3, 150_000);
    let made = app
        .upload(&alex, work, "photo.jpg", Some("image/jpeg"), &photo)
        .await;
    let photo_id = id(&made["node"]["id"]);
    let notes = app
        .upload(&alex, work, "notes.md", None, &[b'x'; 50_000])
        .await;
    let full = app.upload_raw(&alex, work, "more.md", None, b"more").await;
    assert_eq!(full.error_code(), "plan_limit", "{}", full.text());

    delete(&app, &alex, work).await;
    // Deleting made no room.
    let full = app.upload_raw(&alex, root, "more.md", None, b"more").await;
    assert_eq!(full.error_code(), "plan_limit");
    back(&app, &alex, work).await;
    let read = app
        .get(&format!("/v1/nodes/{photo_id}/content"), &alex)
        .await;
    assert!(read.body == photo);
    delete(&app, &alex, id(&notes["node"]["id"])).await;
    back(&app, &alex, id(&notes["node"]["id"])).await;
    // And it takes no room from anyone: the total is what it was.
    let mut conn = app.db.pool.acquire().await.unwrap();
    assert_eq!(
        db::stored_bytes(&mut conn, app.workspace_id).await.unwrap(),
        200_000
    );
}

/// The folder it goes back into may sit deeper than it did: files and folders still nest at most
/// 100 levels.
#[tokio::test]
async fn nothing_comes_back_below_the_deepest_level() {
    let app = TestApp::new().await;
    let alex = app.token();
    let root = app.root("Marketing").await;
    let chain = async |mut at: Uuid, levels: usize| {
        for level in 0..levels {
            at = folder(&app, &alex, at, &format!("{level}")).await;
        }
        at
    };
    let place = folder(&app, &alex, root, "Place").await;
    let tall = folder(&app, &alex, place, "Tall").await;
    chain(tall, 48).await;
    let short = file(&app, &alex, place, "short.md").await;
    delete(&app, &alex, tall).await;
    delete(&app, &alex, short).await;

    // Place at level 51: Tall would be at 52, and the last folder in it at 100.
    let deep = chain(root, 50).await;
    let moved = app.move_node(&alex, place, deep, None).await;
    assert_eq!(moved.status, StatusCode::OK, "{}", moved.text());
    back(&app, &alex, tall).await;
    delete(&app, &alex, tall).await;
    // One level down, it no longer fits. A file beside it does.
    let deeper = folder(&app, &alex, deep, "One more").await;
    let moved = app.move_node(&alex, place, deeper, None).await;
    assert_eq!(moved.status, StatusCode::OK, "{}", moved.text());
    let journal = app.journal().await;
    let refused = undelete(&app, &alex, tall).await;
    assert_eq!(
        refused.status,
        StatusCode::BAD_REQUEST,
        "{}",
        refused.text()
    );
    assert_eq!(refused.error_code(), "invalid");
    assert_eq!(app.journal().await, journal);
    let still = app.get(&format!("/v1/nodes/{tall}"), &alex).await;
    assert_eq!(still.status, StatusCode::NOT_FOUND);
    back(&app, &alex, short).await;
}

/// A damaged tree (folders that are each other's parent) ends the walk, and is refused.
#[tokio::test]
async fn a_damaged_tree_never_hangs() {
    let app = TestApp::new().await;
    let alex = app.token();
    let root = app.root("Marketing").await;
    let a = folder(&app, &alex, root, "a").await;
    let b = folder(&app, &alex, a, "b").await;
    let c = file(&app, &alex, b, "c.md").await;
    delete(&app, &alex, a).await;
    sqlx::query("UPDATE storage.nodes SET parent_id = $2 WHERE id = $1")
        .bind(a)
        .bind(b)
        .execute(&app.db.pool)
        .await
        .unwrap();
    for node in [a, b, c] {
        let answer = tokio::time::timeout(Duration::from_secs(5), undelete(&app, &alex, node))
            .await
            .expect("an answer");
        assert_eq!(answer.error_code(), "parent_gone", "{}", answer.text());
    }
}

// ---------------------------------------------------------------------------------------------
// Devices that follow the change log
// ---------------------------------------------------------------------------------------------

/// A file or folder as someone on the other end knows it: its parent, its name and its version.
type Known = BTreeMap<Uuid, (Option<Uuid>, String, Option<i64>)>;

/// A device that follows `GET /v1/tree?since=`, the way the sync engine does: what changed is
/// written over what it has, then what was removed goes with everything in it.
#[derive(Default)]
struct Device {
    cursor: Option<String>,
    files: Known,
}

impl Device {
    async fn sync(&mut self, app: &TestApp, token: &str) {
        let uri = match &self.cursor {
            Some(cursor) => format!("/v1/tree?since={cursor}"),
            None => "/v1/tree".into(),
        };
        let tree = app.get(&uri, token).await.json();
        for node in tree["nodes"].as_array().unwrap() {
            self.files.insert(id(&node["id"]), known(node));
        }
        for gone in tree["removed"].as_array().unwrap() {
            let mut gone = vec![id(gone)];
            while let Some(node) = gone.pop() {
                self.files.remove(&node);
                let inside = self.files.iter().filter(|(_, f)| f.0 == Some(node));
                gone.extend(inside.map(|(id, _)| *id));
            }
        }
        self.cursor = Some(tree["cursor"].as_str().unwrap().to_string());
    }
}

fn known(node: &Value) -> (Option<Uuid>, String, Option<i64>) {
    (
        node["parentId"]
            .as_str()
            .map(|parent| parent.parse().unwrap()),
        node["name"].as_str().unwrap().to_string(),
        node["version"].as_i64(),
    )
}

async fn now(app: &TestApp, token: &str) -> Known {
    let mut fresh = Device::default();
    fresh.sync(app, token).await;
    fresh.files
}

/// Every row that comes back carries the change's number, so whoever asks "what changed since"
/// gets the folder and everything in it: a device that was offline the whole time, one that saw
/// the delete, and one that never had any of it.
#[tokio::test]
async fn devices_that_follow_the_log_end_with_the_same_files() {
    let app = TestApp::new().await;
    let alex = app.token();
    let root = app.root("Marketing").await;
    let mut never = Device::default();
    never.sync(&app, &alex).await;
    let launch = folder(&app, &alex, root, "Launch").await;
    let drafts = folder(&app, &alex, launch, "Drafts").await;
    let plan = file(&app, &alex, drafts, "plan.md").await;
    let old = file(&app, &alex, drafts, "old.md").await;
    let mut offline = Device::default();
    offline.sync(&app, &alex).await;
    delete(&app, &alex, old).await;
    let mut between = Device::default();
    between.sync(&app, &alex).await;
    delete(&app, &alex, launch).await;
    let mut saw = Device {
        cursor: offline.cursor.clone(),
        files: offline.files.clone(),
    };
    saw.sync(&app, &alex).await;
    assert_eq!(saw.files.len(), 1);
    let cursor = saw.cursor.clone().unwrap();

    file(&app, &alex, root, "Launch").await;
    back(&app, &alex, launch).await;
    // The delta names the three that came back, parents first, and nothing as removed.
    let delta = app
        .get(&format!("/v1/tree?since={cursor}"), &alex)
        .await
        .json();
    let came: Vec<&str> = delta["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["path"].as_str().unwrap())
        .collect();
    assert_eq!(
        came,
        [
            "/Marketing/Launch",
            "/Marketing/Launch 2",
            "/Marketing/Launch 2/Drafts",
            "/Marketing/Launch 2/Drafts/plan.md"
        ]
    );
    assert_eq!(delta["removed"], json!([]));
    assert_eq!(delta["full"], false);

    let truth = now(&app, &alex).await;
    assert!(truth.contains_key(&plan) && !truth.contains_key(&old));
    for device in [&mut never, &mut offline, &mut between, &mut saw] {
        device.sync(&app, &alex).await;
        assert_eq!(device.files, truth);
        // Asking again finds nothing new.
        let cursor = device.cursor.clone().unwrap();
        let quiet = app.get(&format!("/v1/tree?since={cursor}"), &alex).await;
        assert_eq!(quiet.json()["nodes"], json!([]));
    }
}

/// A small, seeded source of choices.
struct Dice(u64);

impl Dice {
    fn roll(&mut self, sides: usize) -> usize {
        let bytes = random_bytes(self.0, 8);
        self.0 = u64::from_le_bytes(bytes.try_into().unwrap());
        (self.0 >> 16) as usize % sides
    }

    fn pick<T: Copy>(&mut self, from: &[T]) -> Option<T> {
        (!from.is_empty()).then(|| from[self.roll(from.len())])
    }
}

/// The tree as it should be, kept by hand: what each delete took along is written down as it
/// happens.
struct Model {
    parent: HashMap<Uuid, Option<Uuid>>,
    name: HashMap<Uuid, String>,
    version: HashMap<Uuid, Option<i64>>,
    /// The delete a node went with.
    gone: HashMap<Uuid, usize>,
    /// In the order they were made, so a seed always plays the same game.
    all: Vec<Uuid>,
}

impl Model {
    fn live(&self) -> Vec<Uuid> {
        let live = |id: &&Uuid| !self.gone.contains_key(id);
        self.all.iter().filter(live).copied().collect()
    }

    fn root_of(&self, mut node: Uuid) -> Uuid {
        while let Some(parent) = self.parent[&node] {
            node = parent;
        }
        node
    }

    /// `node` and everything in it, whether it is there or not.
    fn inside(&self, node: Uuid) -> HashSet<Uuid> {
        let mut found = HashSet::from([node]);
        // A folder may have moved into one made after it: look until nothing more turns up.
        loop {
            let more: Vec<Uuid> = self
                .all
                .iter()
                .filter(|id| !found.contains(id))
                .filter(|id| self.parent[id].is_some_and(|parent| found.contains(&parent)))
                .copied()
                .collect();
            if more.is_empty() {
                return found;
            }
            found.extend(more);
        }
    }

    fn taken(&self, folder: Uuid, name: &str, but: Uuid) -> bool {
        self.live().into_iter().any(|id| {
            id != but
                && self.parent[&id] == Some(folder)
                && self.name[&id].to_lowercase() == name.to_lowercase()
        })
    }

    fn known(&self) -> Known {
        self.live()
            .into_iter()
            .map(|id| {
                (
                    id,
                    (self.parent[&id], self.name[&id].clone(), self.version[&id]),
                )
            })
            .collect()
    }
}

/// Hundreds of changes at random (made, saved, renamed, moved within and between team folders,
/// deleted, brought back), against a tree kept by hand. After each, the service has what the model
/// has; and three devices, one always on, one now and then, one offline until the end, all get
/// there from the log.
#[tokio::test]
async fn whatever_happens_only_what_went_together_returns() {
    for seed in [1, 2, 3] {
        let app = TestApp::new().await;
        let alex = app.token();
        let roots = [app.root("Marketing").await, app.root("Sales").await];
        let mut dice = Dice(seed);
        let mut model = Model {
            parent: roots.iter().map(|root| (*root, None)).collect(),
            name: HashMap::from([(roots[0], "Marketing".into()), (roots[1], "Sales".into())]),
            version: roots.iter().map(|root| (*root, None)).collect(),
            gone: HashMap::new(),
            all: roots.to_vec(),
        };
        let (mut always, mut sometimes, mut offline) =
            (Device::default(), Device::default(), Device::default());
        for device in [&mut always, &mut sometimes, &mut offline] {
            device.sync(&app, &alex).await;
        }
        let names = ["a.md", "A 2.md", "Notes", "x.design"];
        let mut came_back = 0;
        for step in 0..250 {
            let live = model.live();
            let folders: Vec<Uuid> = live
                .iter()
                .filter(|id| model.version[id].is_none())
                .copied()
                .collect();
            let inner: Vec<Uuid> = live
                .iter()
                .filter(|id| model.parent[id].is_some())
                .copied()
                .collect();
            let name = names[dice.roll(names.len())];
            match dice.roll(10) {
                0..=2 => {
                    let parent = dice.pick(&folders).unwrap();
                    let is_folder = dice.roll(2) == 0;
                    let taken = model.taken(parent, name, Uuid::nil());
                    let made = app
                        .json(
                            Method::POST,
                            "/v1/nodes",
                            &alex,
                            json!({ "parentId": parent, "name": name,
                                "kind": if is_folder { "folder" } else { "file" } }),
                        )
                        .await;
                    assert_eq!(
                        made.status == StatusCode::CREATED,
                        !taken,
                        "{}",
                        made.text()
                    );
                    if !taken {
                        let node = id(&made.json()["id"]);
                        model.all.push(node);
                        model.parent.insert(node, Some(parent));
                        model.name.insert(node, name.into());
                        model.version.insert(node, (!is_folder).then_some(1));
                    }
                }
                3 => {
                    let files: Vec<Uuid> = live
                        .iter()
                        .filter(|id| model.version[id].is_some())
                        .copied()
                        .collect();
                    if let Some(node) = dice.pick(&files) {
                        let base = model.version[&node].unwrap();
                        let words = format!("step {step}").into_bytes();
                        let saved = save(&app, &alex, node, base, words).await;
                        assert_eq!(saved.status, StatusCode::OK, "{}", saved.text());
                        model.version.insert(node, Some(base + 1));
                    }
                }
                4..=5 => {
                    let (Some(node), Some(to)) = (dice.pick(&inner), dice.pick(&folders)) else {
                        continue;
                    };
                    let old = (model.parent[&node], model.name[&node].clone());
                    let into_itself = model.inside(node).contains(&to);
                    let taken = model.taken(to, &old.1, node);
                    let (from, onto) = (model.root_of(node), model.root_of(to));
                    let ticket = (from != onto).then(|| app.ticket(node, from, to, onto));
                    let moved = app.move_node(&alex, node, to, ticket.as_deref()).await;
                    assert_eq!(
                        moved.status == StatusCode::OK,
                        !into_itself && !taken,
                        "{}",
                        moved.text()
                    );
                    if moved.status == StatusCode::OK {
                        model.parent.insert(node, Some(to));
                    }
                }
                6 => {
                    if let Some(node) = dice.pick(&inner) {
                        let taken = model.taken(model.parent[&node].unwrap(), name, node);
                        let named = app
                            .json(
                                Method::PATCH,
                                &format!("/v1/nodes/{node}"),
                                &alex,
                                json!({ "name": name }),
                            )
                            .await;
                        assert_eq!(named.status == StatusCode::OK, !taken, "{}", named.text());
                        if !taken {
                            model.name.insert(node, name.into());
                        }
                    }
                }
                7..=8 => {
                    if let Some(node) = dice.pick(&inner) {
                        delete(&app, &alex, node).await;
                        for id in model.inside(node) {
                            model.gone.entry(id).or_insert(step);
                        }
                    }
                }
                _ => {
                    let gone: Vec<Uuid> = model
                        .all
                        .iter()
                        .filter(|id| model.gone.contains_key(id))
                        .copied()
                        .collect();
                    let Some(node) = dice.pick(&gone) else {
                        continue;
                    };
                    let parent = model.parent[&node].unwrap();
                    let answer = undelete(&app, &alex, node).await;
                    if model.gone.contains_key(&parent) {
                        assert_eq!(answer.error_code(), "parent_gone", "{}", answer.text());
                        continue;
                    }
                    assert_eq!(answer.status, StatusCode::CREATED, "{}", answer.text());
                    came_back += 1;
                    let was = model.name[&node].clone();
                    let (stem, ending) = match was.rfind('.') {
                        Some(dot) => was.split_at(dot),
                        None => (was.as_str(), ""),
                    };
                    let name = (1..)
                        .map(|n| match n {
                            1 => was.clone(),
                            n => format!("{stem} {n}{ending}"),
                        })
                        .find(|name| !model.taken(parent, name, node))
                        .unwrap();
                    assert_eq!(answer.json()["name"], name.as_str());
                    model.name.insert(node, name);
                    let with = model.gone[&node];
                    for id in model.inside(node) {
                        if model.gone.get(&id) == Some(&with) {
                            model.gone.remove(&id);
                        }
                    }
                }
            }
            always.sync(&app, &alex).await;
            assert_eq!(always.files, model.known(), "seed {seed}, step {step}");
            if dice.roll(9) == 0 {
                sometimes.sync(&app, &alex).await;
                assert_eq!(sometimes.files, always.files, "seed {seed}, step {step}");
            }
        }
        assert!(came_back > 5, "seed {seed} brought back {came_back}");
        assert_eq!(now(&app, &alex).await, model.known(), "seed {seed}");
        for device in [&mut sometimes, &mut offline] {
            device.sync(&app, &alex).await;
            assert_eq!(device.files, model.known(), "seed {seed}");
        }
    }
}
