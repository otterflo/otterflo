//! Items of a private root shared with a person (contracts/person-shares.md; the `items` claim in
//! contracts/access-token.md, "Items"). A token reaches the item and what is in it, with the
//! item's actions, at `/Shared with you/<as>/…`, and nothing else of the root: never the item's
//! siblings, never the item once it moved out of the root or was deleted. The item's own node is
//! never renamed, moved or deleted through it, and nothing moves out of it.

mod common;

use axum::http::{Method, StatusCode};
use common::*;
use serde_json::{Value, json};
use uuid::Uuid;

const ALL: &[&str] = &["list", "read", "write"];
const VIEW: &[&str] = &["list", "read"];

/// A version-8 UUID: what the product API makes for a private root.
fn private_id() -> Uuid {
    uuid::Builder::from_custom_bytes(*Uuid::new_v4().as_bytes()).into_uuid()
}

struct World {
    app: TestApp,
    /// Sam's My files.
    mine: Uuid,
    /// Sam's own token for it.
    owner: String,
    /// `/My files/Clients/Pitch` (shared) and what is in it.
    pitch: Uuid,
    notes: Uuid,
    deck: Uuid,
    /// `/My files/Clients/beside.md`, beside it (never shared).
    beside: Uuid,
    /// `/My files/Rate card.md` (shared on its own).
    rate: Uuid,
    team: Uuid,
}

fn item(node: Uuid, root: Uuid, actions: &[&str], name: &str) -> Value {
    json!({ "node": node, "root": root, "actions": actions, "as": name })
}

/// Dana's token: `roots` as given, and `items`.
fn dana(app: &TestApp, roots: &[(Uuid, &[&str])], items: Vec<Value>) -> String {
    let mut spec = app.spec();
    spec.user_id = "u_dana".into();
    spec.name = "Dana Brooks".into();
    spec.roots = roots
        .iter()
        .map(|(root, actions)| {
            (
                root.to_string(),
                actions.iter().map(|a| a.to_string()).collect(),
            )
        })
        .collect();
    spec.items = Some(Value::Array(items));
    app.signer.mint(&spec).unwrap()
}

async fn world() -> World {
    let app = TestApp::new().await;
    let mine = private_id();
    let made = app
        .internal(
            Method::POST,
            &format!("/internal/v1/workspaces/{}/roots", app.workspace_id),
            json!({ "rootId": mine, "name": "My files", "private": true }),
        )
        .await;
    assert_eq!(made.status, StatusCode::CREATED, "{}", made.text());
    let owner = app.token_for(mine, ALL);
    let clients = id(&app.folder(&owner, mine, "Clients").await["id"]);
    let pitch = id(&app.folder(&owner, clients, "Pitch").await["id"]);
    let notes = id(&app
        .upload(
            &owner,
            pitch,
            "notes.md",
            Some("text/markdown"),
            b"Q1 pitch notes\n",
        )
        .await["node"]["id"]);
    let drafts = id(&app.folder(&owner, pitch, "Drafts").await["id"]);
    let deck = id(&app
        .upload(&owner, drafts, "deck.md", Some("text/markdown"), b"deck\n")
        .await["node"]["id"]);
    let beside = id(&app
        .upload(
            &owner,
            clients,
            "beside.md",
            Some("text/markdown"),
            b"not shared\n",
        )
        .await["node"]["id"]);
    let rate = id(&app
        .upload(
            &owner,
            mine,
            "Rate card.md",
            Some("text/markdown"),
            b"rates\n",
        )
        .await["node"]["id"]);
    let team = app.root("Sales").await;
    World {
        app,
        mine,
        owner,
        pitch,
        notes,
        deck,
        beside,
        rate,
        team,
    }
}

fn paths(tree: &Value) -> Vec<String> {
    let mut paths: Vec<String> = tree["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["path"].as_str().unwrap().to_string())
        .collect();
    paths.sort();
    paths
}

#[tokio::test]
async fn view_reads_inside_the_item_and_nothing_else() {
    let w = world().await;
    let app = &w.app;
    let token = dana(app, &[], vec![item(w.pitch, w.mine, VIEW, "Pitch")]);

    // The item, what is in it, at its paths for Dana.
    let node = app.get(&format!("/v1/nodes/{}", w.notes), &token).await;
    assert_eq!(node.status, StatusCode::OK, "{}", node.text());
    assert_eq!(node.json()["path"], "/Shared with you/Pitch/notes.md");
    let top = app.get(&format!("/v1/nodes/{}", w.pitch), &token).await;
    assert_eq!(top.json()["path"], "/Shared with you/Pitch");
    let content = app
        .get(&format!("/v1/nodes/{}/content", w.notes), &token)
        .await;
    assert_eq!(content.status, StatusCode::OK);
    assert_eq!(content.text(), "Q1 pitch notes\n");
    let versions = app
        .get(&format!("/v1/nodes/{}/versions", w.deck), &token)
        .await;
    assert_eq!(versions.status, StatusCode::OK, "{}", versions.text());

    // Nothing beside it, above it, or anywhere else in the root: as if it didn't exist.
    for node in [w.beside, w.rate, w.mine] {
        for uri in [
            format!("/v1/nodes/{node}"),
            format!("/v1/nodes/{node}/content"),
        ] {
            let answer = app.get(&uri, &token).await;
            // The status alone: the body of a refused read is never printed.
            assert_eq!(answer.status, StatusCode::NOT_FOUND, "{uri}");
        }
    }

    // The tree: the item and what is in it, at their paths, never the owner's.
    let tree = app.get("/v1/tree", &token).await;
    assert_eq!(tree.status, StatusCode::OK, "{}", tree.text());
    assert_eq!(
        paths(&tree.json()),
        vec![
            "/Shared with you/Pitch",
            "/Shared with you/Pitch/Drafts",
            "/Shared with you/Pitch/Drafts/deck.md",
            "/Shared with you/Pitch/notes.md",
        ]
    );
    assert!(!tree.text().contains("Clients"), "{}", tree.text());
    assert!(!tree.text().contains("beside.md"), "{}", tree.text());

    // A listing under it.
    let listed = app
        .get(&format!("/v1/tree?under={}&depth=1", w.pitch), &token)
        .await;
    assert_eq!(listed.status, StatusCode::OK, "{}", listed.text());
    assert_eq!(
        paths(&listed.json()),
        vec![
            "/Shared with you/Pitch/Drafts",
            "/Shared with you/Pitch/notes.md"
        ]
    );

    // By path.
    let resolved = app
        .get(
            &format!(
                "/v1/resolve?path={}",
                encode("/shared WITH you/pitch/Drafts/deck.md")
            ),
            &token,
        )
        .await;
    assert_eq!(resolved.status, StatusCode::OK, "{}", resolved.text());
    assert_eq!(id(&resolved.json()["id"]), w.deck);
    assert_eq!(
        resolved.json()["path"],
        "/Shared with you/Pitch/Drafts/deck.md"
    );
    let outside = app
        .get(
            &format!("/v1/resolve?path={}", encode("/My files/Clients/beside.md")),
            &token,
        )
        .await;
    assert_eq!(outside.status, StatusCode::NOT_FOUND);

    // View can't change anything.
    let save = app
        .send(
            Method::PUT,
            &format!("/v1/nodes/{}/content?baseVersion=1", w.notes),
            Some(&token),
            Some("text/markdown"),
            b"changed\n".to_vec(),
        )
        .await;
    assert_eq!(save.status, StatusCode::FORBIDDEN, "{}", save.text());
    let made = app
        .json(
            Method::POST,
            "/v1/nodes",
            &token,
            json!({ "parentId": w.pitch, "name": "new.md", "kind": "file" }),
        )
        .await;
    assert_eq!(made.status, StatusCode::FORBIDDEN, "{}", made.text());

    // grep doesn't search items.
    let grep = app
        .json(
            Method::POST,
            "/v1/grep",
            &token,
            json!({ "pattern": "pitch" }),
        )
        .await;
    assert!(!grep.text().contains("notes.md"), "{}", grep.text());
}

#[tokio::test]
async fn edit_changes_what_is_inside_but_never_the_item_itself() {
    let w = world().await;
    let app = &w.app;
    let token = dana(
        app,
        &[(w.team, ALL)],
        vec![item(w.pitch, w.mine, ALL, "Pitch")],
    );

    // Content, new files and folders inside, renames and moves inside.
    let save = app
        .send(
            Method::PUT,
            &format!("/v1/nodes/{}/content?baseVersion=1", w.notes),
            Some(&token),
            Some("text/markdown"),
            b"Q1 pitch notes, edited\n".to_vec(),
        )
        .await;
    assert_eq!(save.status, StatusCode::OK, "{}", save.text());
    assert_eq!(
        save.json()["node"]["path"],
        "/Shared with you/Pitch/notes.md"
    );
    let made = app
        .upload(
            &token,
            w.pitch,
            "agenda.md",
            Some("text/markdown"),
            b"agenda\n",
        )
        .await;
    assert_eq!(made["node"]["path"], "/Shared with you/Pitch/agenda.md");
    let folder = app.folder(&token, w.pitch, "Final").await;
    assert_eq!(folder["path"], "/Shared with you/Pitch/Final");
    let moved = app.move_node(&token, w.deck, id(&folder["id"]), None).await;
    assert_eq!(moved.status, StatusCode::OK, "{}", moved.text());
    assert_eq!(moved.json()["path"], "/Shared with you/Pitch/Final/deck.md");
    let renamed = app
        .json(
            Method::PATCH,
            &format!("/v1/nodes/{}", w.notes),
            &token,
            json!({ "name": "pitch notes.md" }),
        )
        .await;
    assert_eq!(renamed.status, StatusCode::OK, "{}", renamed.text());

    // The owner sees the change at their own path, by Dana.
    let own = app.get(&format!("/v1/nodes/{}", w.notes), &w.owner).await;
    assert_eq!(own.json()["path"], "/My files/Clients/Pitch/pitch notes.md");
    assert_eq!(own.json()["updatedBy"]["name"], "Dana Brooks");

    // The item itself: no rename, no move, no delete.
    let rename_item = app
        .json(
            Method::PATCH,
            &format!("/v1/nodes/{}", w.pitch),
            &token,
            json!({ "name": "Mine now" }),
        )
        .await;
    assert_eq!(
        rename_item.status,
        StatusCode::FORBIDDEN,
        "{}",
        rename_item.text()
    );
    let delete_item = app
        .send(
            Method::DELETE,
            &format!("/v1/nodes/{}", w.pitch),
            Some(&token),
            None,
            Vec::<u8>::new(),
        )
        .await;
    assert_eq!(
        delete_item.status,
        StatusCode::FORBIDDEN,
        "{}",
        delete_item.text()
    );

    // Nothing moves out of it: not into the rest of the root, not into Dana's team folder.
    let to_root = app.move_node(&token, w.notes, w.mine, None).await;
    assert_eq!(to_root.status, StatusCode::NOT_FOUND, "{}", to_root.text());
    let to_team = app.move_node(&token, w.notes, w.team, None).await;
    assert_eq!(to_team.status, StatusCode::FORBIDDEN, "{}", to_team.text());
    let ticket = app.ticket(w.notes, w.mine, w.team, w.team);
    let with_ticket = app.move_node(&token, w.notes, w.team, Some(&ticket)).await;
    assert_eq!(
        with_ticket.status,
        StatusCode::FORBIDDEN,
        "{}",
        with_ticket.text()
    );
    // Nor into it from Dana's team folder.
    let plan = app
        .upload(&token, w.team, "plan.md", Some("text/markdown"), b"plan\n")
        .await;
    let into = app
        .move_node(&token, id(&plan["node"]["id"]), w.pitch, None)
        .await;
    assert_eq!(into.status, StatusCode::FORBIDDEN, "{}", into.text());

    // Something inside can be deleted.
    let gone = app
        .send(
            Method::DELETE,
            &format!("/v1/nodes/{}", id(&made["node"]["id"])),
            Some(&token),
            None,
            Vec::<u8>::new(),
        )
        .await;
    assert_eq!(gone.status, StatusCode::NO_CONTENT, "{}", gone.text());
}

#[tokio::test]
async fn an_item_moved_out_or_deleted_reaches_nothing() {
    let w = world().await;
    let app = &w.app;
    let token = dana(
        app,
        &[],
        vec![
            item(w.pitch, w.mine, VIEW, "Pitch"),
            item(w.rate, w.mine, VIEW, "Rate card.md"),
        ],
    );
    assert_eq!(
        app.get(&format!("/v1/nodes/{}", w.notes), &token)
            .await
            .status,
        StatusCode::OK
    );

    // The owner moves Pitch into a team folder (a move ticket from the API): gone for Dana, even
    // in the team folder it is now in, which her token doesn't name.
    let mut spec = app.spec();
    spec.roots = [
        (
            w.mine.to_string(),
            ALL.iter().map(|a| a.to_string()).collect(),
        ),
        ("*".to_string(), ALL.iter().map(|a| a.to_string()).collect()),
    ]
    .into();
    let owner_everywhere = app.signer.mint(&spec).unwrap();
    let ticket = app.ticket(w.pitch, w.mine, w.team, w.team);
    let moved = app
        .move_node(&owner_everywhere, w.pitch, w.team, Some(&ticket))
        .await;
    assert_eq!(moved.status, StatusCode::OK, "{}", moved.text());
    for node in [w.pitch, w.notes] {
        let answer = app.get(&format!("/v1/nodes/{node}"), &token).await;
        assert_eq!(answer.status, StatusCode::NOT_FOUND, "{}", answer.text());
    }
    let tree = app.get("/v1/tree", &token).await;
    assert_eq!(paths(&tree.json()), vec!["/Shared with you/Rate card.md"]);

    // The owner deletes the rate card: gone too, and the tree's changes say so.
    let cursor = tree.json()["cursor"].as_str().unwrap().to_string();
    let deleted = app
        .send(
            Method::DELETE,
            &format!("/v1/nodes/{}", w.rate),
            Some(&w.owner),
            None,
            Vec::<u8>::new(),
        )
        .await;
    assert_eq!(deleted.status, StatusCode::NO_CONTENT, "{}", deleted.text());
    let answer = app.get(&format!("/v1/nodes/{}", w.rate), &token).await;
    assert_eq!(answer.status, StatusCode::NOT_FOUND);
    let changes = app.get(&format!("/v1/tree?since={cursor}"), &token).await;
    assert_eq!(changes.status, StatusCode::OK, "{}", changes.text());
    let removed: Vec<Uuid> = changes.json()["removed"]
        .as_array()
        .unwrap()
        .iter()
        .map(id)
        .collect();
    assert!(removed.contains(&w.rate), "{}", changes.text());
    assert!(paths(&app.get("/v1/tree", &token).await.json()).is_empty());
}

/// Dana sees a team folder and, through a share, a folder of Sam's own. What Sam moves from the
/// one into the other is still there for her, so the changes list it where it is now and don't
/// say that it's gone: a computer that was off would drop its files.
#[tokio::test]
async fn what_moves_from_a_team_folder_into_an_item_is_not_gone() {
    let w = world().await;
    let app = &w.app;
    let mut spec = app.spec();
    spec.roots = [(w.mine, ALL), (w.team, ALL)]
        .map(|(root, may)| {
            (
                root.to_string(),
                may.iter().map(|a| a.to_string()).collect(),
            )
        })
        .into();
    let owner = app.signer.mint(&spec).unwrap();
    let launch = id(&app.folder(&owner, w.team, "Launch").await["id"]);
    let mut made = Vec::new();
    for name in ["budget.md", "old.md", "plan.md"] {
        let file = app
            .upload(&owner, launch, name, Some("text/markdown"), b"words\n")
            .await;
        made.push(id(&file["node"]["id"]));
    }
    let secret = app
        .upload(&owner, w.team, "secret.md", None, b"Sam's only\n")
        .await;
    let secret = id(&secret["node"]["id"]);
    let token = dana(
        app,
        &[(w.team, ALL)],
        vec![item(w.pitch, w.mine, VIEW, "Pitch")],
    );
    let before = app.get("/v1/tree", &token).await.json();
    let since = format!("/v1/tree?since={}", before["cursor"].as_str().unwrap());

    // Deleted before the move, and one of the two brought back after it.
    let delete = async |node: Uuid| {
        let gone = app
            .send(
                Method::DELETE,
                &format!("/v1/nodes/{node}"),
                Some(&owner),
                None,
                "",
            )
            .await;
        assert_eq!(gone.status, StatusCode::NO_CONTENT, "{}", gone.text());
    };
    let [budget, old, plan] = made[..] else {
        unreachable!()
    };
    delete(old).await;
    delete(plan).await;
    for (node, to) in [(launch, w.pitch), (secret, w.mine)] {
        let ticket = app.ticket(node, w.team, to, w.mine);
        let moved = app.move_node(&owner, node, to, Some(&ticket)).await;
        assert_eq!(moved.status, StatusCode::OK, "{}", moved.text());
    }
    let back = app
        .send(
            Method::POST,
            &format!("/v1/nodes/{plan}/undelete"),
            Some(&owner),
            None,
            "",
        )
        .await;
    assert_eq!(back.status, StatusCode::CREATED, "{}", back.text());

    let changes = app.get(&since, &token).await.json();
    assert_eq!(
        paths(&changes),
        [
            "/Shared with you/Pitch/Launch",
            "/Shared with you/Pitch/Launch/budget.md",
            "/Shared with you/Pitch/Launch/plan.md",
        ]
    );
    let removed: Vec<Uuid> = changes["removed"]
        .as_array()
        .unwrap()
        .iter()
        .map(id)
        .collect();
    for (node, gone) in [
        (launch, false),
        (budget, false),
        (plan, false),
        (old, true),
        (secret, true),
    ] {
        assert_eq!(removed.contains(&node), gone, "{changes:#}");
    }
}

/// A move inside one root changes only the folder that moved. For who has just the shared folder
/// it goes into, all of it is new, so the changes list what is in it too.
#[tokio::test]
async fn a_folder_moved_into_an_item_brings_what_is_in_it() {
    let w = world().await;
    let app = &w.app;
    let launch = id(&app.folder(&w.owner, w.mine, "Launch").await["id"]);
    let plans = id(&app.folder(&w.owner, launch, "Plans").await["id"]);
    let mut made = Vec::new();
    for name in ["old.md", "plan.md"] {
        let file = app
            .upload(&w.owner, plans, name, Some("text/markdown"), b"words\n")
            .await;
        made.push(id(&file["node"]["id"]));
    }
    let old = made[0];
    let gone = app
        .send(
            Method::DELETE,
            &format!("/v1/nodes/{old}"),
            Some(&w.owner),
            None,
            "",
        )
        .await;
    assert_eq!(gone.status, StatusCode::NO_CONTENT, "{}", gone.text());
    let token = dana(app, &[], vec![item(w.pitch, w.mine, VIEW, "Pitch")]);
    let before = app.get("/v1/tree", &token).await.json();
    let since = format!("/v1/tree?since={}", before["cursor"].as_str().unwrap());

    let moved = app.move_node(&w.owner, launch, w.pitch, None).await;
    assert_eq!(moved.status, StatusCode::OK, "{}", moved.text());
    let changes = app.get(&since, &token).await.json();
    assert_eq!(
        paths(&changes),
        [
            "/Shared with you/Pitch/Launch",
            "/Shared with you/Pitch/Launch/Plans",
            "/Shared with you/Pitch/Launch/Plans/plan.md",
        ]
    );
    // What was deleted before Dana had the folder isn't named.
    assert_eq!(changes["removed"], json!([]));

    // Nothing more once she has it.
    let since = format!("/v1/tree?since={}", changes["cursor"].as_str().unwrap());
    let quiet = app.get(&since, &token).await.json();
    assert_eq!(
        (&quiet["nodes"], &quiet["removed"]),
        (&json!([]), &json!([]))
    );
}

#[tokio::test]
async fn an_item_is_bound_to_its_root_and_claims_are_read_strictly() {
    let w = world().await;
    let app = &w.app;
    // An item naming another root than the node's reaches nothing.
    let wrong_root = dana(app, &[], vec![item(w.pitch, private_id(), ALL, "Pitch")]);
    let answer = app
        .get(&format!("/v1/nodes/{}", w.notes), &wrong_root)
        .await;
    assert_eq!(answer.status, StatusCode::NOT_FOUND);

    // Entries that don't fit are dropped: no `list`, a name with a slash, a repeated name.
    let odd = dana(
        app,
        &[],
        vec![
            item(w.pitch, w.mine, &["read"], "Pitch"),
            item(w.rate, w.mine, VIEW, "a/b"),
            json!({ "node": "not-a-uuid", "root": w.mine, "actions": VIEW, "as": "x" }),
        ],
    );
    for node in [w.notes, w.rate] {
        let answer = app.get(&format!("/v1/nodes/{node}"), &odd).await;
        assert_eq!(answer.status, StatusCode::NOT_FOUND, "{}", answer.text());
    }

    // Nested items: the outer one's paths, and the union of their actions.
    let nested = dana(
        app,
        &[],
        vec![
            item(w.pitch, w.mine, VIEW, "Pitch"),
            item(w.notes, w.mine, ALL, "notes.md"),
        ],
    );
    let node = app.get(&format!("/v1/nodes/{}", w.notes), &nested).await;
    assert_eq!(node.json()["path"], "/Shared with you/Pitch/notes.md");
    let save = app
        .send(
            Method::PUT,
            &format!("/v1/nodes/{}/content?baseVersion=1", w.notes),
            Some(&nested),
            Some("text/markdown"),
            b"edited through the inner item\n".to_vec(),
        )
        .await;
    assert_eq!(save.status, StatusCode::OK, "{}", save.text());
    let tree = app.get("/v1/tree", &nested).await;
    let listed = paths(&tree.json());
    assert_eq!(
        listed.iter().filter(|p| p.ends_with("notes.md")).count(),
        1,
        "{listed:?}"
    );
    // The inner item's own node is still the item: no rename.
    let rename = app
        .json(
            Method::PATCH,
            &format!("/v1/nodes/{}", w.notes),
            &nested,
            json!({ "name": "x.md" }),
        )
        .await;
    assert_eq!(rename.status, StatusCode::FORBIDDEN, "{}", rename.text());
}

#[tokio::test]
async fn chunks_of_shared_files_are_readable_and_others_are_not() {
    let w = world().await;
    let app = &w.app;
    // Big enough to be chunked.
    let big: Vec<u8> = (0..600_000u32).map(|i| (i % 249) as u8).collect();
    let shared = app
        .upload(&w.owner, w.pitch, "photo.png", Some("image/png"), &big)
        .await;
    let other: Vec<u8> = (0..600_000u32).map(|i| (i % 241) as u8).collect();
    app.upload(&w.owner, w.mine, "private.png", Some("image/png"), &other)
        .await;
    let token = dana(app, &[], vec![item(w.pitch, w.mine, VIEW, "Pitch")]);
    let manifest = app
        .get(
            &format!("/v1/nodes/{}/manifest", id(&shared["node"]["id"])),
            &token,
        )
        .await;
    assert_eq!(manifest.status, StatusCode::OK, "{}", manifest.text());
    let hash = manifest.json()["chunks"][0]["hash"]
        .as_str()
        .unwrap()
        .to_string();
    let chunk = app.get(&format!("/v1/chunks/{hash}"), &token).await;
    assert_eq!(chunk.status, StatusCode::OK, "{}", chunk.text());

    let owner_manifest = app.get("/v1/tree?match=private", &w.owner).await;
    let private_id = id(&owner_manifest.json()["nodes"][0]["id"]);
    let private_manifest = app
        .get(&format!("/v1/nodes/{private_id}/manifest"), &w.owner)
        .await;
    let private_hash = private_manifest.json()["chunks"][0]["hash"]
        .as_str()
        .unwrap()
        .to_string();
    let refused = app.get(&format!("/v1/chunks/{private_hash}"), &token).await;
    assert_eq!(refused.status, StatusCode::NOT_FOUND, "{}", refused.text());
}

#[tokio::test]
async fn a_file_moved_out_of_a_shared_folder_is_refused_at_once_with_the_same_token() {
    let w = world().await;
    let app = &w.app;
    let token = dana(app, &[], vec![item(w.pitch, w.mine, ALL, "Pitch")]);
    let content = format!("/v1/nodes/{}/content", w.notes);
    let read = app.get(&content, &token).await;
    assert_eq!(read.status, StatusCode::OK, "{}", read.text());
    let link = app
        .send(
            Method::POST,
            &format!("/v1/nodes/{}/download-link", w.notes),
            Some(&token),
            None,
            Vec::<u8>::new(),
        )
        .await;
    assert_eq!(link.status, StatusCode::OK, "{}", link.text());
    let link = link.json()["path"].as_str().unwrap().to_string();
    let fetched = app
        .send(Method::GET, &link, None, None, Vec::<u8>::new())
        .await;
    assert_eq!(fetched.status, StatusCode::OK, "{}", fetched.text());

    // A rename that keeps it inside Pitch: still Dana's to read, at its new name.
    let renamed = app
        .json(
            Method::PATCH,
            &format!("/v1/nodes/{}", w.notes),
            &w.owner,
            json!({ "name": "notes v2.md" }),
        )
        .await;
    assert_eq!(renamed.status, StatusCode::OK, "{}", renamed.text());
    let node = app.get(&format!("/v1/nodes/{}", w.notes), &token).await;
    assert_eq!(node.status, StatusCode::OK, "{}", node.text());
    assert_eq!(node.json()["path"], "/Shared with you/Pitch/notes v2.md");
    assert_eq!(app.get(&content, &token).await.status, StatusCode::OK);

    // The owner moves it out of Pitch, to elsewhere in the same My files: the very next read with
    // the same token is refused, and so is the link made before.
    let moved = app.move_node(&w.owner, w.notes, w.mine, None).await;
    assert_eq!(moved.status, StatusCode::OK, "{}", moved.text());
    for uri in [
        format!("/v1/nodes/{}", w.notes),
        content.clone(),
        format!("/v1/nodes/{}/versions", w.notes),
        format!("/v1/nodes/{}/manifest", w.notes),
        format!(
            "/v1/resolve?path={}",
            encode("/Shared with you/Pitch/notes v2.md")
        ),
    ] {
        assert_eq!(
            app.get(&uri, &token).await.status,
            StatusCode::NOT_FOUND,
            "{uri}"
        );
    }
    let again = app
        .send(
            Method::POST,
            &format!("/v1/nodes/{}/download-link", w.notes),
            Some(&token),
            None,
            Vec::<u8>::new(),
        )
        .await;
    assert_eq!(again.status, StatusCode::NOT_FOUND);
    let stale = app
        .send(Method::GET, &link, None, None, Vec::<u8>::new())
        .await;
    assert_eq!(stale.status, StatusCode::NOT_FOUND);
    let write = app
        .send(
            Method::PUT,
            &format!("{content}?baseVersion=1"),
            Some(&token),
            Some("text/markdown"),
            b"changed".to_vec(),
        )
        .await;
    assert_eq!(write.status, StatusCode::NOT_FOUND);

    // A folder moved out takes what is in it: the deck in Drafts.
    assert_eq!(
        app.get(&format!("/v1/nodes/{}", w.deck), &token)
            .await
            .status,
        StatusCode::OK
    );
    let drafts = id(&app
        .get(&format!("/v1/nodes/{}", w.deck), &w.owner)
        .await
        .json()["parentId"]);
    let out = app.move_node(&w.owner, drafts, w.mine, None).await;
    assert_eq!(out.status, StatusCode::OK, "{}", out.text());
    assert_eq!(
        app.get(&format!("/v1/nodes/{}", w.deck), &token)
            .await
            .status,
        StatusCode::NOT_FOUND
    );
}
