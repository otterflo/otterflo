//! The live view over real WebSockets, with a Yjs client for pages (contracts/live.md).

mod common;

use std::collections::VecDeque;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use axum::http::header::SEC_WEBSOCKET_PROTOCOL;
use axum::http::{HeaderValue, Method, StatusCode};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use common::*;
use futures::{SinkExt, StreamExt};
use object_store::memory::InMemory;
use otterflo_storage::auth::TokenVerifier;
use otterflo_storage::live::{HEAP_PER_STATE_BYTE, Limits, Live, LiveConfig, Rate, Rates, Timings};
use otterflo_storage::{AppState, feed, router};
use serde_json::{Value, json};
use tokio::net::{TcpListener, TcpStream};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};
use uuid::Uuid;
use yrs::sync::SyncMessage;
use yrs::updates::decoder::Decode;
use yrs::updates::encoder::Encode;
use yrs::{
    Doc, GetString, Map, ReadTxn, StateVector, Text, Transact, Update, Xml, XmlElementPrelim,
    XmlFragment, XmlOut, XmlTextPrelim,
};

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

const SYNC: u8 = 0;
const AWARENESS: u8 = 1;
const ALL: &[&str] = &["list", "read", "write"];
const READ: &[&str] = &["list", "read"];

/// Short clocks, so the tests don't wait on the contract's.
fn fast() -> LiveConfig {
    LiveConfig {
        timings: Timings {
            hello: Duration::from_secs(2),
            reconnecting: Duration::from_secs(1),
            away_handoff: Duration::from_millis(300),
            snapshot: Duration::from_millis(100),
            tick: Duration::from_millis(50),
            // Saves count every edit before the flush as included; `room.rs` tests the window.
            flush_window: Duration::ZERO,
            ..Timings::default()
        },
        ..LiveConfig::default()
    }
}

async fn start(live: LiveConfig) -> (TestApp, SocketAddr) {
    start_with(Options {
        live,
        ..Options::default()
    })
    .await
}

async fn start_with(options: Options) -> (TestApp, SocketAddr) {
    let app = TestApp::with(options).await;
    let addr = serve(app.router.clone()).await;
    (app, addr)
}

async fn serve(router: axum::Router) -> SocketAddr {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, router).await.unwrap();
    });
    addr
}

/// A person's token: `roots` maps a root id (or `"*"`) to its actions.
fn person(app: &TestApp, user: &str, name: &str, roots: &[(String, &[&str])]) -> String {
    let mut spec = app.spec();
    spec.user_id = user.into();
    spec.name = name.into();
    spec.roots = roots
        .iter()
        .map(|(root, actions)| {
            (
                root.clone(),
                actions.iter().map(|a| a.to_string()).collect(),
            )
        })
        .collect();
    app.signer.mint(&spec).unwrap()
}

fn everywhere() -> Vec<(String, &'static [&'static str])> {
    vec![("*".to_string(), ALL)]
}

/// Opens the socket the way the web app does: the token offered as `bearer.<token>` next to
/// `otterflo.live`, which is all the server answers with.
async fn open(addr: SocketAddr, token: &str) -> Socket {
    let mut request = format!("ws://{addr}/v1/live")
        .into_client_request()
        .unwrap();
    request.headers_mut().insert(
        SEC_WEBSOCKET_PROTOCOL,
        HeaderValue::from_str(&format!("otterflo.live, bearer.{token}")).unwrap(),
    );
    let (socket, response) = tokio_tungstenite::connect_async(request).await.unwrap();
    assert_eq!(response.headers()[SEC_WEBSOCKET_PROTOCOL], "otterflo.live");
    socket
}

struct Client {
    socket: Socket,
    /// Frames read while waiting for another.
    inbox: VecDeque<Message>,
    /// Every text frame, for checks on what a session was ever told.
    seen: Vec<String>,
    session: String,
    welcome: Value,
}

fn is_ping(message: &Message) -> bool {
    match message {
        Message::Ping(_) | Message::Pong(_) => true,
        Message::Text(text) => text.as_str() == r#"{"t":"ping"}"#,
        _ => false,
    }
}

impl Client {
    async fn connect(addr: SocketAddr, token: &str, tab: &str, view: Value) -> Self {
        let socket = open(addr, token).await;
        Self::hello(socket, tab, view).await
    }

    async fn hello(socket: Socket, tab: &str, view: Value) -> Self {
        let mut client = Self {
            socket,
            inbox: VecDeque::new(),
            seen: Vec::new(),
            session: String::new(),
            welcome: Value::Null,
        };
        client
            .send(
                json!({ "t": "hello", "tab": tab, "app": "web", "state": "active", "view": view }),
            )
            .await;
        let welcome = client.json("welcome").await;
        client.session = welcome["session"].as_str().unwrap().to_string();
        client.welcome = welcome;
        client
    }

    async fn send(&mut self, message: Value) {
        self.socket
            .send(Message::text(message.to_string()))
            .await
            .unwrap();
    }

    async fn send_frame(&mut self, channel: u8, node: Uuid, payload: &[u8]) {
        let mut data = vec![channel];
        data.extend_from_slice(node.as_bytes());
        data.extend_from_slice(payload);
        self.socket.send(Message::binary(data)).await.unwrap();
    }

    /// The next frame, or `None` once `wait` passes.
    async fn read(&mut self, wait: Duration) -> Option<Message> {
        loop {
            let message = match tokio::time::timeout(wait, self.socket.next()).await {
                Ok(Some(Ok(message))) => message,
                Ok(Some(Err(err))) => panic!("WebSocket error: {err}"),
                Ok(None) => panic!("the socket closed"),
                Err(_) => return None,
            };
            if is_ping(&message) {
                continue;
            }
            if let Message::Text(text) = &message {
                self.seen.push(text.to_string());
            }
            return Some(message);
        }
    }

    /// The first frame (already read or still to come) that `wanted` accepts.
    async fn take(&mut self, what: &str, wanted: impl Fn(&Message) -> bool) -> Message {
        if let Some(i) = self.inbox.iter().position(&wanted) {
            return self.inbox.remove(i).unwrap();
        }
        loop {
            let message = self
                .read(Duration::from_secs(5))
                .await
                .unwrap_or_else(|| panic!("no {what} within five seconds; had {:?}", self.inbox));
            if wanted(&message) {
                return message;
            }
            self.inbox.push_back(message);
        }
    }

    async fn json(&mut self, t: &str) -> Value {
        let message = self
            .take(
                t,
                |m| matches!(m, Message::Text(text) if text_type(text) == t),
            )
            .await;
        serde_json::from_str(message.to_text().unwrap()).unwrap()
    }

    async fn json_for(&mut self, t: &str, node: Uuid) -> Value {
        let node = node.to_string();
        let message = self
            .take(t, |m| match m {
                Message::Text(text) => {
                    let value: Value = serde_json::from_str(text).unwrap();
                    value["t"] == t && value["node"] == node.as_str()
                }
                _ => false,
            })
            .await;
        serde_json::from_str(message.to_text().unwrap()).unwrap()
    }

    async fn frame(&mut self, channel: u8, node: Uuid) -> Vec<u8> {
        let message = self
            .take("binary frame", |m| match m {
                Message::Binary(data) => {
                    data.len() >= 17 && data[0] == channel && &data[1..17] == node.as_bytes()
                }
                _ => false,
            })
            .await;
        message.into_data()[17..].to_vec()
    }

    /// Reads for `wait` and fails if anything `unwanted` arrives. Everything else is kept.
    async fn quiet(&mut self, what: &str, wait: Duration, unwanted: impl Fn(&Message) -> bool) {
        assert!(
            !self.inbox.iter().any(&unwanted),
            "unexpected {what}: {:?}",
            self.inbox
        );
        let until = tokio::time::Instant::now() + wait;
        while let Some(left) = until.checked_duration_since(tokio::time::Instant::now()) {
            match self.read(left).await {
                Some(message) => {
                    assert!(!unwanted(&message), "unexpected {what}: {message:?}");
                    self.inbox.push_back(message);
                }
                None => return,
            }
        }
    }

    async fn close_code(&mut self) -> u16 {
        loop {
            let message = tokio::time::timeout(Duration::from_secs(5), self.socket.next())
                .await
                .expect("no close within five seconds");
            match message {
                Some(Ok(Message::Close(Some(frame)))) => return frame.code.into(),
                Some(Ok(Message::Close(None))) => panic!("closed without a code"),
                Some(Ok(_)) => continue,
                Some(Err(err)) => panic!("WebSocket error: {err}"),
                None => panic!("closed without a close frame"),
            }
        }
    }

    async fn join(&mut self, node: Uuid, kind: &str) -> Value {
        let mut join = json!({ "t": "join", "node": node, "kind": kind });
        if kind == "page" {
            join["body"] = json!("whole");
        }
        self.send(join).await;
        self.json_for("room", node).await
    }

    async fn error(&mut self) -> Value {
        self.json("error").await
    }

    /// The next `people` message about someone `wanted` picks out, and what it says of them.
    async fn about(&mut self, wanted: impl Fn(&Value) -> bool) -> Value {
        let matches = |text: &str| -> Option<Value> {
            let value: Value = serde_json::from_str(text).ok()?;
            if value["t"] != "people" {
                return None;
            }
            value["upsert"]
                .as_array()?
                .iter()
                .find(|p| wanted(p))
                .cloned()
        };
        let message = self
            .take(
                "people",
                |m| matches!(m, Message::Text(text) if matches(text).is_some()),
            )
            .await;
        matches(message.to_text().unwrap()).unwrap()
    }

    /// Waits for `people` removing `session`.
    async fn removed(&mut self, session: &str) {
        self.take("removal", |m| match m {
            Message::Text(text) => serde_json::from_str::<Value>(text).is_ok_and(|value| {
                value["t"] == "people"
                    && value["remove"]
                        .as_array()
                        .is_some_and(|gone| gone.iter().any(|s| s == session))
            }),
            _ => false,
        })
        .await;
    }
}

fn text_type(text: &str) -> String {
    serde_json::from_str::<Value>(text)
        .ok()
        .and_then(|value| value["t"].as_str().map(str::to_string))
        .unwrap_or_default()
}

async fn close_code(socket: &mut Socket) -> u16 {
    loop {
        match tokio::time::timeout(Duration::from_secs(5), socket.next())
            .await
            .expect("no close within five seconds")
        {
            Some(Ok(Message::Close(Some(frame)))) => return frame.code.into(),
            Some(Ok(_)) => continue,
            other => panic!("expected a close frame, got {other:?}"),
        }
    }
}

// ---------------------------------------------------------------------------------------------
// A Yjs client, as the web app's editor would be
// ---------------------------------------------------------------------------------------------

/// The page as the seeder builds it: one paragraph of `text` in the XML fragment `page`, and
/// `meta` with the generation and the version it was built from.
fn built(text: &str, generation: &str, version: i64) -> Doc {
    let doc = Doc::new();
    let page = doc.get_or_insert_xml_fragment("page");
    let meta = doc.get_or_insert_map("meta");
    {
        let mut txn = doc.transact_mut();
        let paragraph = page.insert(&mut txn, 0, XmlElementPrelim::empty("paragraph"));
        paragraph.insert(&mut txn, 0, XmlTextPrelim::new(text));
        meta.insert(&mut txn, "generation", generation.to_string());
        meta.insert(&mut txn, "seededFrom", version as f64);
    }
    doc
}

fn page_text(doc: &Doc) -> String {
    let page = doc.get_or_insert_xml_fragment("page");
    page.get_string(&doc.transact())
}

/// Types `words` at `at` in the first paragraph; the change as an update.
fn type_in(doc: &Doc, at: u32, words: &str) -> Vec<u8> {
    let page = doc.get_or_insert_xml_fragment("page");
    let mut txn = doc.transact_mut();
    let Some(XmlOut::Element(paragraph)) = page.get(&txn, 0) else {
        panic!("no paragraph");
    };
    let Some(XmlOut::Text(text)) = paragraph.get(&txn, 0) else {
        panic!("no text");
    };
    text.insert(&mut txn, at, words);
    txn.encode_update_v1()
}

/// Adds a paragraph at the end, as a merge of someone else's version would.
fn add_paragraph(doc: &Doc, words: &str) -> Vec<u8> {
    let page = doc.get_or_insert_xml_fragment("page");
    let mut txn = doc.transact_mut();
    let len = page.len(&txn);
    let paragraph = page.insert(&mut txn, len, XmlElementPrelim::empty("paragraph"));
    paragraph.insert(&mut txn, 0, XmlTextPrelim::new(words));
    txn.encode_update_v1()
}

fn whole(doc: &Doc) -> Vec<u8> {
    doc.transact()
        .encode_state_as_update_v1(&StateVector::default())
}

fn step1(doc: &Doc) -> Vec<u8> {
    SyncMessage::SyncStep1(doc.transact().state_vector()).encode_v1()
}

fn update(changes: Vec<u8>) -> Vec<u8> {
    SyncMessage::Update(changes).encode_v1()
}

fn apply(doc: &Doc, update: &[u8]) {
    doc.transact_mut()
        .apply_update(Update::decode_v1(update).unwrap())
        .unwrap();
}

/// Handles a sync message from the server: applies updates, answers step 1.
fn answer(doc: &Doc, payload: &[u8]) -> Option<Vec<u8>> {
    match SyncMessage::decode_v1(payload).unwrap() {
        SyncMessage::SyncStep1(sv) => {
            Some(SyncMessage::SyncStep2(doc.transact().encode_state_as_update_v1(&sv)).encode_v1())
        }
        SyncMessage::SyncStep2(changes) | SyncMessage::Update(changes) => {
            apply(doc, &changes);
            None
        }
    }
}

/// After `room` with a document: answers the server's step 1 with step 2, sends step 1 and
/// applies the server's step 2.
async fn sync(client: &mut Client, doc: &Doc, node: Uuid) {
    let server_step1 = client.frame(SYNC, node).await;
    let reply = answer(doc, &server_step1).expect("the server opens with step 1");
    client.send_frame(SYNC, node, &reply).await;
    client.send_frame(SYNC, node, &step1(doc)).await;
    loop {
        let payload = client.frame(SYNC, node).await;
        let step2 = matches!(
            SyncMessage::decode_v1(&payload).unwrap(),
            SyncMessage::SyncStep2(_)
        );
        if let Some(reply) = answer(doc, &payload) {
            client.send_frame(SYNC, node, &reply).await;
        }
        if step2 {
            return;
        }
    }
}

/// Applies the next sync frame for `node`.
async fn receive(client: &mut Client, doc: &Doc, node: Uuid) {
    let payload = client.frame(SYNC, node).await;
    if let Some(reply) = answer(doc, &payload) {
        client.send_frame(SYNC, node, &reply).await;
    }
}

/// Seeds a page room from its `room` message (role seed), then takes the room's step 1.
async fn seed(client: &mut Client, room: &Value, text: &str) -> Doc {
    assert_eq!(room["role"], "seed", "{room}");
    let node: Uuid = room["node"].as_str().unwrap().parse().unwrap();
    let generation = room["generation"].as_str().unwrap();
    let doc = built(text, generation, room["version"].as_i64().unwrap());
    client
        .send(json!({ "t": "seed", "node": node, "generation": generation, "update": STANDARD.encode(whole(&doc)) }))
        .await;
    let ready = client.json_for("room", node).await;
    assert_eq!(ready["seeding"], false, "{ready}");
    assert_eq!(ready["generation"], room["generation"]);
    sync(client, &doc, node).await;
    doc
}

/// A file in `root` with `text`; its id.
async fn file(app: &TestApp, root: Uuid, name: &str, text: &str) -> Uuid {
    let made = app
        .upload(&app.token(), root, name, None, text.as_bytes())
        .await;
    id(&made["node"]["id"])
}

fn view(node: Option<Uuid>) -> Value {
    match node {
        Some(node) => json!({ "activity": "files", "node": node }),
        None => json!({ "activity": "files" }),
    }
}

fn person_in<'a>(people: &'a Value, user: &str) -> &'a Value {
    people
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["userId"] == user)
        .unwrap_or_else(|| panic!("{user} is not listed: {people}"))
}

fn awareness(entries: &[(u64, u32, Value)]) -> Vec<u8> {
    // varuint count, then each: varuint client, varuint clock, varstring JSON.
    fn varuint(out: &mut Vec<u8>, mut n: u64) {
        while n >= 0x80 {
            out.push((n as u8) | 0x80);
            n >>= 7;
        }
        out.push(n as u8);
    }
    let mut out = Vec::new();
    varuint(&mut out, entries.len() as u64);
    for (client, clock, state) in entries {
        varuint(&mut out, *client);
        varuint(&mut out, u64::from(*clock));
        let json = state.to_string();
        varuint(&mut out, json.len() as u64);
        out.extend_from_slice(json.as_bytes());
    }
    out
}

// ---------------------------------------------------------------------------------------------
// Presence
// ---------------------------------------------------------------------------------------------

/// A private root's node never reaches a session whose token doesn't name the root; colors are
/// handed out per person, and a tab that comes back keeps its entry.
#[tokio::test]
async fn people_see_each_other_cut_by_access() {
    let (app, addr) = start(fast()).await;
    let marketing = app.root("Marketing").await;
    let private = uuid::Builder::from_custom_bytes(*Uuid::new_v4().as_bytes()).into_uuid();
    let made = app
        .internal(
            Method::POST,
            &format!("/internal/v1/workspaces/{}/roots", app.workspace_id),
            json!({ "rootId": private, "name": "My files", "private": true }),
        )
        .await;
    assert_eq!(made.status, StatusCode::CREATED, "{}", made.text());
    let plan = file(&app, marketing, "Plan.md", "# Plan").await;
    let mine = person(
        &app,
        "u_alex",
        "Alex Morgan",
        &[("*".into(), ALL), (private.to_string(), ALL)],
    );
    let made = app
        .upload(&mine, private, "Salary notes.md", None, b"# Mine")
        .await;
    let secret = id(&made["node"]["id"]);

    // Alex, in the private file; Sam, whose "*" never reaches a private root; Dana, Marketing only.
    let mut alex = Client::connect(addr, &mine, "tab-alex-1", view(Some(secret))).await;
    let mut sam = Client::connect(
        addr,
        &person(&app, "u_sam", "Sam Taylor", &everywhere()),
        "tab-sam-01",
        view(None),
    )
    .await;
    let mut dana = Client::connect(
        addr,
        &person(
            &app,
            "u_dana",
            "Dana Brooks",
            &[(marketing.to_string(), READ)],
        ),
        "tab-dana-1",
        view(None),
    )
    .await;

    // Alex sees their own view whole; Sam and Dana get the activity only.
    let listed = person_in(&alex.welcome["people"], "u_alex");
    assert_eq!(listed["view"]["node"], secret.to_string());
    assert_eq!(listed["view"]["title"], "Salary notes.md");
    for client in [&sam, &dana] {
        let listed = person_in(&client.welcome["people"], "u_alex");
        assert_eq!(listed["view"], json!({ "activity": "files" }), "{listed}");
        assert_eq!(listed["name"], "Alex Morgan");
        assert_eq!(listed["state"], "active");
        assert_eq!(listed["app"], "web");
        assert_eq!(listed["device"], Value::Null);
        assert!(listed["since"].is_string());
    }
    // Colors: the lowest free index, per person.
    assert_eq!(person_in(&dana.welcome["people"], "u_alex")["color"], 0);
    assert_eq!(person_in(&dana.welcome["people"], "u_sam")["color"], 1);
    assert_eq!(person_in(&dana.welcome["people"], "u_dana")["color"], 2);
    let arrived = alex.about(|p| p["userId"] == "u_sam").await;
    assert_eq!(arrived["color"], 1);
    assert_eq!(alex.about(|p| p["userId"] == "u_dana").await["color"], 2);

    // Alex opens the plan: everyone may see that.
    alex.send(json!({ "t": "view", "state": "active", "view": view(Some(plan)) }))
        .await;
    for client in [&mut sam, &mut dana] {
        let seen = client
            .about(|p| p["userId"] == "u_alex" && p["view"]["node"] == plan.to_string())
            .await;
        assert_eq!(seen["view"]["title"], "Plan.md");
    }

    // Back in the private file, and idle: the others see the state, not the file.
    alex.send(json!({ "t": "view", "state": "idle", "view": view(Some(secret)) }))
        .await;
    for client in [&mut sam, &mut dana] {
        let seen = client
            .about(|p| p["userId"] == "u_alex" && p["state"] == "idle")
            .await;
        assert_eq!(seen["view"], json!({ "activity": "files" }));
    }

    // A second tab of Sam's shares Sam's color.
    let sam_two = Client::connect(
        addr,
        &person(&app, "u_sam", "Sam Taylor", &everywhere()),
        "tab-sam-02",
        view(None),
    )
    .await;
    let tabs: Vec<&Value> = sam_two.welcome["people"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|p| p["userId"] == "u_sam")
        .collect();
    assert_eq!(tabs.len(), 2);
    assert!(tabs.iter().all(|p| p["color"] == 1));

    // Sam's first tab drops: listed as reconnecting, then back on the same entry.
    let sam_session = sam.session.clone();
    drop(sam);
    alex.about(|p| p["session"] == sam_session.as_str() && p["state"] == "reconnecting")
        .await;
    let sam = Client::connect(
        addr,
        &person(&app, "u_sam", "Sam Taylor", &everywhere()),
        "tab-sam-01",
        view(None),
    )
    .await;
    assert_eq!(sam.session, sam_session);
    alex.about(|p| p["session"] == sam_session.as_str() && p["state"] == "active")
        .await;
    // A tab that doesn't come back goes after the grace period; Sam keeps the color.
    let second = sam_two.session.clone();
    drop(sam_two);
    alex.about(|p| p["session"] == second.as_str() && p["state"] == "reconnecting")
        .await;
    alex.removed(&second).await;

    // Nothing Dana or Sam's second tab was ever told named the private file.
    dana.quiet("frames", Duration::from_millis(200), |_| false)
        .await;
    for text in dana.seen.iter() {
        assert!(!text.contains(&secret.to_string()), "{text}");
        assert!(!text.contains("Salary notes"), "{text}");
    }
    drop(sam);
}

/// Awareness passes between a room's sessions; entries naming someone else are dropped, and a
/// session's entries go when it leaves.
#[tokio::test]
async fn awareness_passes_between_sessions() {
    let (app, addr) = start(fast()).await;
    let marketing = app.root("Marketing").await;
    let design = file(&app, marketing, "Home.design.json", "{}").await;
    let mut alex = Client::connect(
        addr,
        &person(&app, "u_alex", "Alex Morgan", &everywhere()),
        "tab-alex-1",
        view(None),
    )
    .await;
    let mut sam = Client::connect(
        addr,
        &person(&app, "u_sam", "Sam Taylor", &everywhere()),
        "tab-sam-01",
        view(None),
    )
    .await;
    let room = alex.join(design, "presence").await;
    assert_eq!(room["kind"], "presence");
    assert_eq!(room["readOnly"], false);
    sam.join(design, "presence").await;

    let pointer = json!({ "user": { "userId": "u_alex", "name": "Alex Morgan", "color": "#2563EB" }, "design": { "pointer": { "x": 120, "y": 480 } } });
    let spoof = json!({ "user": { "userId": "u_sam", "name": "Sam Taylor" } });
    alex.send_frame(
        AWARENESS,
        design,
        &awareness(&[(11, 1, pointer.clone()), (12, 1, spoof)]),
    )
    .await;
    let passed = sam.frame(AWARENESS, design).await;
    let update = yrs::sync::AwarenessUpdate::decode_v1(&passed).unwrap();
    assert_eq!(update.clients.len(), 1, "only Alex's own entry passes");
    let entry = update.clients.get(&yrs::ClientID::new(11)).unwrap();
    assert_eq!(serde_json::from_str::<Value>(&entry.json).unwrap(), pointer);

    // A session joining later gets what's current.
    let mut alex_two = Client::connect(
        addr,
        &person(&app, "u_alex", "Alex Morgan", &everywhere()),
        "tab-alex-2",
        view(None),
    )
    .await;
    alex_two.join(design, "presence").await;
    let current = alex_two.frame(AWARENESS, design).await;
    let current = yrs::sync::AwarenessUpdate::decode_v1(&current).unwrap();
    assert!(current.clients.contains_key(&yrs::ClientID::new(11)));

    // Sam can't move Alex's pointer.
    sam.send_frame(
        AWARENESS,
        design,
        &awareness(&[(11, 9, json!({ "user": { "userId": "u_sam" } }))]),
    )
    .await;
    alex.quiet("awareness", Duration::from_millis(200), |m| {
        matches!(m, Message::Binary(_))
    })
    .await;

    // Alex leaves: Alex's entry goes for everyone.
    alex.send(json!({ "t": "leave", "node": design })).await;
    let removed = sam.frame(AWARENESS, design).await;
    let removed = yrs::sync::AwarenessUpdate::decode_v1(&removed).unwrap();
    let entry = removed.clients.get(&yrs::ClientID::new(11)).unwrap();
    assert_eq!(&*entry.json, "null");
    assert_eq!(entry.clock, 2);
}

// ---------------------------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------------------------

/// Three tabs open a page at once: one seeds, and everyone syncs the same document.
#[tokio::test]
async fn one_seed_under_concurrent_joins() {
    let (app, addr) = start(fast()).await;
    let marketing = app.root("Marketing").await;
    let plan = file(&app, marketing, "Plan.md", "Hello").await;
    let mut clients = Vec::new();
    for (user, name) in [
        ("u_alex", "Alex Morgan"),
        ("u_sam", "Sam Taylor"),
        ("u_dana", "Dana Brooks"),
    ] {
        let token = person(&app, user, name, &everywhere());
        clients.push(Client::connect(addr, &token, &format!("tab-{user}"), view(Some(plan))).await);
    }
    for client in clients.iter_mut() {
        client
            .send(json!({ "t": "join", "node": plan, "kind": "page", "body": "whole" }))
            .await;
    }
    let mut rooms = Vec::new();
    for client in clients.iter_mut() {
        rooms.push(client.json_for("room", plan).await);
    }
    let seeders: Vec<usize> = (0..3).filter(|i| rooms[*i]["role"] == "seed").collect();
    assert_eq!(seeders.len(), 1, "{rooms:?}");
    let generation = rooms[0]["generation"].clone();
    for room in &rooms {
        assert_eq!(room["seeding"], true);
        assert_eq!(room["generation"], generation);
        assert_eq!(room["version"], 1);
        assert_eq!(room["kind"], "page");
        assert_eq!(room["body"], "whole");
        assert_eq!(room["readOnly"], false);
    }
    let seeder = seeders[0];
    let doc = seed(&mut clients[seeder], &rooms[seeder], "Hello").await;
    for (i, client) in clients.iter_mut().enumerate() {
        if i == seeder {
            continue;
        }
        let ready = client.json_for("room", plan).await;
        assert_eq!(
            (ready["seeding"].clone(), ready["role"].clone()),
            (json!(false), json!("sync"))
        );
        assert_eq!(ready["generation"], generation);
        let copy = Doc::new();
        sync(client, &copy, plan).await;
        assert_eq!(page_text(&copy), page_text(&doc));
    }
    assert_eq!(page_text(&doc), "<paragraph>Hello</paragraph>");

    // The snapshot holds the same generation, once.
    tokio::time::sleep(Duration::from_millis(300)).await;
    let (stored, has_state): (Uuid, bool) = sqlx::query_as(
        "SELECT generation, state IS NOT NULL FROM storage.live_rooms WHERE node_id = $1",
    )
    .bind(plan)
    .fetch_one(&app.db.pool)
    .await
    .unwrap();
    assert_eq!(stored.to_string(), generation.as_str().unwrap());
    assert!(has_state);
}

/// A seeder that sends nothing in time loses the job: a new generation, the next joiner seeds,
/// and the late seed is ignored.
#[tokio::test]
async fn a_late_seeder_loses_the_job() {
    let mut live = fast();
    live.timings.seed = Duration::from_secs(1);
    let (app, addr) = start(live).await;
    let marketing = app.root("Marketing").await;
    let plan = file(&app, marketing, "Plan.md", "Hello").await;
    let mut slow = Client::connect(
        addr,
        &person(&app, "u_alex", "Alex Morgan", &everywhere()),
        "tab-alex-1",
        view(None),
    )
    .await;
    let mut next = Client::connect(
        addr,
        &person(&app, "u_sam", "Sam Taylor", &everywhere()),
        "tab-sam-01",
        view(None),
    )
    .await;
    let first = slow.join(plan, "page").await;
    assert_eq!(first["role"], "seed");
    let waiting = next.join(plan, "page").await;
    assert_eq!(
        (waiting["role"].clone(), waiting["seeding"].clone()),
        (json!("sync"), json!(true))
    );

    // The job moves on, with a new generation.
    let moved = next.json_for("room", plan).await;
    assert_eq!(moved["role"], "seed");
    assert_ne!(moved["generation"], first["generation"]);
    let told = slow.json_for("room", plan).await;
    assert_eq!(
        (told["role"].clone(), told["seeding"].clone()),
        (json!("sync"), json!(true))
    );
    assert_eq!(told["generation"], moved["generation"]);

    // The late seed is ignored; the new seeder's lands.
    let stale = built("Stale", first["generation"].as_str().unwrap(), 1);
    slow.send(json!({ "t": "seed", "node": plan, "generation": first["generation"], "update": STANDARD.encode(whole(&stale)) }))
        .await;
    slow.quiet(
        "room",
        Duration::from_millis(150),
        |m| matches!(m, Message::Text(t) if text_type(t) == "room"),
    )
    .await;
    let doc = seed(&mut next, &moved, "Hello").await;
    let ready = slow.json_for("room", plan).await;
    assert_eq!(ready["seeding"], false);
    let copy = Doc::new();
    sync(&mut slow, &copy, plan).await;
    assert_eq!(page_text(&copy), page_text(&doc));
    assert!(!page_text(&copy).contains("Stale"));
}

/// A session without `write` loads the page but never changes it, never seeds and never writes.
#[tokio::test]
async fn read_only_sessions_cannot_change_a_page() {
    let (app, addr) = start(fast()).await;
    let marketing = app.root("Marketing").await;
    let plan = file(&app, marketing, "Plan.md", "Hello").await;
    let mut reader = Client::connect(
        addr,
        &person(
            &app,
            "u_dana",
            "Dana Brooks",
            &[(marketing.to_string(), READ)],
        ),
        "tab-dana-1",
        view(None),
    )
    .await;
    let mut writer = Client::connect(
        addr,
        &person(&app, "u_alex", "Alex Morgan", &everywhere()),
        "tab-alex-1",
        view(None),
    )
    .await;

    // First in, but it may not write: it doesn't seed.
    let room = reader.join(plan, "page").await;
    assert_eq!(room["readOnly"], true);
    assert_eq!(
        (room["role"].clone(), room["seeding"].clone()),
        (json!("sync"), json!(true))
    );
    let room = writer.join(plan, "page").await;
    let doc = seed(&mut writer, &room, "Hello").await;
    let ready = reader.json_for("room", plan).await;
    assert_eq!(
        (ready["seeding"].clone(), ready["readOnly"].clone()),
        (json!(false), json!(true))
    );
    let copy = Doc::new();
    sync(&mut reader, &copy, plan).await;
    assert_eq!(page_text(&copy), page_text(&doc));
    let became = writer.json_for("writer", plan).await;
    assert_eq!(became["writer"], true);

    // Its typing goes nowhere.
    let typed = type_in(&copy, 5, " from Dana");
    reader.send_frame(SYNC, plan, &update(typed)).await;
    writer
        .quiet("sync frame", Duration::from_millis(300), |m| {
            matches!(m, Message::Binary(_))
        })
        .await;
    let fresh = Doc::new();
    let mut later = Client::connect(
        addr,
        &person(&app, "u_sam", "Sam Taylor", &everywhere()),
        "tab-sam-01",
        view(None),
    )
    .await;
    later.join(plan, "page").await;
    sync(&mut later, &fresh, plan).await;
    assert_eq!(page_text(&fresh), "<paragraph>Hello</paragraph>");

    // Nor can it save, merge or seed.
    let generation = ready["generation"].clone();
    reader
        .send(json!({ "t": "flush", "node": plan, "generation": generation, "base": 1, "text": "Hacked" }))
        .await;
    assert_eq!(reader.error().await["code"], "not_writer");
    reader
        .send(json!({ "t": "merged", "node": plan, "generation": generation, "version": 2, "update": "" }))
        .await;
    assert_eq!(reader.error().await["code"], "not_writer");
    let versions = app
        .get(&format!("/v1/nodes/{plan}/versions"), &app.token())
        .await;
    assert_eq!(versions.json()["versions"].as_array().unwrap().len(), 1);
}

/// Saves carry the most recent editor as createdBy and everyone who edited as editors; a seed
/// and a merge never count as editing. The writer hands on when away.
#[tokio::test]
async fn saves_carry_created_by_and_editors() {
    let (app, addr) = start(fast()).await;
    let marketing = app.root("Marketing").await;
    let plan = file(&app, marketing, "Plan.md", "Hello").await;
    let mut spec = app.spec();
    spec.user_id = "u_alex".into();
    spec.name = "Alex Morgan".into();
    spec.device = Some("Alex's Mac".into());
    let alex_token = app.signer.mint(&spec).unwrap();
    let mut alex = Client::connect(addr, &alex_token, "tab-alex-1", view(Some(plan))).await;
    let mut sam = Client::connect(
        addr,
        &person(&app, "u_sam", "Sam Taylor", &everywhere()),
        "tab-sam-01",
        view(Some(plan)),
    )
    .await;

    let room = alex.join(plan, "page").await;
    let alex_doc = seed(&mut alex, &room, "Hello").await;
    let generation = room["generation"].clone();
    assert_eq!(alex.json_for("writer", plan).await["writer"], true);
    let joined = sam.join(plan, "page").await;
    assert_eq!(
        (joined["writer"].clone(), joined["dirty"].clone()),
        (json!(false), json!(false))
    );
    let sam_doc = Doc::new();
    sync(&mut sam, &sam_doc, plan).await;

    // The seed alone isn't editing: a flush now saves as the writer, with no editors.
    alex.send(json!({ "t": "flush", "node": plan, "generation": generation, "base": 1, "text": "Hello\n" }))
        .await;
    let saved = alex.json_for("saved", plan).await;
    assert_eq!(saved["version"], 2);
    assert_eq!(saved["by"]["userId"], "u_alex");
    assert_eq!(saved["editors"], json!([]));
    assert_eq!(sam.json_for("saved", plan).await["version"], 2);

    // Sam types; Alex, the writer, saves it as Sam's.
    let typed = type_in(&sam_doc, 5, ", Sam");
    sam.send_frame(SYNC, plan, &update(typed)).await;
    receive(&mut alex, &alex_doc, plan).await;
    assert_eq!(page_text(&alex_doc), "<paragraph>Hello, Sam</paragraph>");
    alex.send(json!({ "t": "flush", "node": plan, "generation": generation, "base": 2, "text": "Hello, Sam\n" }))
        .await;
    let saved = alex.json_for("saved", plan).await;
    assert_eq!(saved["version"], 3);
    assert_eq!(saved["by"]["userId"], "u_sam");
    assert_eq!(saved["by"]["device"], Value::Null);
    assert_eq!(
        saved["editors"],
        json!([{ "userId": "u_sam", "name": "Sam Taylor" }])
    );

    // Both type: the most recent is createdBy, with the device from their token.
    let typed = type_in(&sam_doc, 0, "Hi. ");
    sam.send_frame(SYNC, plan, &update(typed)).await;
    receive(&mut alex, &alex_doc, plan).await;
    let typed = type_in(&alex_doc, 0, "A: ");
    alex.send_frame(SYNC, plan, &update(typed)).await;
    receive(&mut sam, &sam_doc, plan).await;
    assert_eq!(page_text(&alex_doc), page_text(&sam_doc));
    alex.send(json!({ "t": "flush", "node": plan, "generation": generation, "base": 3, "text": "A: Hi. Hello, Sam\n" }))
        .await;
    let saved = alex.json_for("saved", plan).await;
    assert_eq!(saved["version"], 4);
    assert_eq!(saved["by"]["userId"], "u_alex");
    assert_eq!(saved["by"]["device"], "Alex's Mac");
    assert_eq!(
        saved["editors"],
        json!([{ "userId": "u_alex", "name": "Alex Morgan" }, { "userId": "u_sam", "name": "Sam Taylor" }])
    );

    // The versions API and the change journal say the same.
    let versions = app
        .get(&format!("/v1/nodes/{plan}/versions"), &app.token())
        .await
        .json();
    let newest = &versions["versions"][0];
    assert_eq!(newest["version"], 4);
    assert_eq!(newest["createdBy"]["userId"], "u_alex");
    assert_eq!(newest["editors"].as_array().unwrap().len(), 2);
    assert_eq!(versions["versions"][3]["editors"], json!([]));
    let content = app
        .get(&format!("/v1/nodes/{plan}/content"), &app.token())
        .await;
    assert_eq!(content.text(), "A: Hi. Hello, Sam\n");
    let (by,): (Value,) = sqlx::query_as(
        "SELECT author FROM storage.changes WHERE node_id = $1 ORDER BY seq DESC LIMIT 1",
    )
    .bind(plan)
    .fetch_one(&app.db.pool)
    .await
    .unwrap();
    assert_eq!(by["userId"], "u_alex");

    // An agent's version, merged: the merge isn't editing either.
    let agent = app
        .send(
            Method::PUT,
            &format!("/v1/nodes/{plan}/content?baseVersion=4"),
            Some(&app.agent_token()),
            Some("text/markdown"),
            "A: Hi. Hello, Sam\n\nFrom the agent\n",
        )
        .await;
    assert_eq!(agent.status, StatusCode::OK, "{}", agent.text());
    assert_eq!(alex.json_for("outside", plan).await["version"], 5);
    let merge = add_paragraph(&alex_doc, "From the agent");
    alex.send(json!({ "t": "merged", "node": plan, "generation": generation, "version": 5, "update": STANDARD.encode(&merge) }))
        .await;
    receive(&mut sam, &sam_doc, plan).await;
    assert_eq!(page_text(&sam_doc), page_text(&alex_doc));
    alex.send(json!({ "t": "flush", "node": plan, "generation": generation, "base": 5, "text": "A: Hi. Hello, Sam\n\nFrom the agent.\n" }))
        .await;
    let saved = alex.json_for("saved", plan).await;
    assert_eq!(saved["version"], 6);
    assert_eq!(saved["by"]["userId"], "u_alex");
    assert_eq!(saved["editors"], json!([]));

    // Away for a while: the writer hands on to someone who isn't.
    alex.send(json!({ "t": "view", "state": "away", "view": view(Some(plan)) }))
        .await;
    let handed = alex.json_for("writer", plan).await;
    assert_eq!(
        (handed["writer"].clone(), handed["version"].clone()),
        (json!(false), json!(6))
    );
    let took = sam.json_for("writer", plan).await;
    assert_eq!(
        (took["writer"].clone(), took["version"].clone()),
        (json!(true), json!(6))
    );
    // Only the writer saves.
    alex.send(
        json!({ "t": "flush", "node": plan, "generation": generation, "base": 6, "text": "x" }),
    )
    .await;
    assert_eq!(alex.error().await["code"], "not_writer");
}

/// A version saved in the moment the first page of a workspace opens reaches it too, though the
/// service only begins to follow the workspace's changes then. Three times, since it comes down to
/// milliseconds.
#[tokio::test]
async fn a_version_saved_as_the_first_page_opens_reaches_it() {
    for _ in 0..3 {
        let (app, addr) = start(fast()).await;
        let marketing = app.root("Marketing").await;
        let plan = file(&app, marketing, "Plan.md", "Hello").await;
        let token = person(&app, "u_alex", "Alex Morgan", &everywhere());
        // Once the upload has given its connections back, all of them are taken while Alex arrives:
        // what begins then has to open one, which takes longer than the steps after it.
        tokio::time::sleep(Duration::from_millis(50)).await;
        let taken: Vec<_> = std::iter::from_fn(|| app.db.pool.try_acquire()).collect();
        let mut alex = Client::connect(addr, &token, "tab-alex-1", view(None)).await;
        drop(taken);
        alex.join(plan, "page").await;
        let saved = app
            .send(
                Method::PUT,
                &format!("/v1/nodes/{plan}/content?baseVersion=1"),
                Some(&app.agent_token()),
                Some("text/markdown"),
                "Hello again",
            )
            .await;
        assert_eq!(saved.status, StatusCode::OK, "{}", saved.text());
        assert_eq!(alex.json_for("outside", plan).await["version"], 2);
    }
}

/// An agent's version reaches the room as `outside`; the writer merges it before saving.
/// Rewind arrives the same way, as a restore; a deleted file leaves its room.
#[tokio::test]
async fn an_agents_version_reaches_the_writer_as_outside() {
    let (app, addr) = start(fast()).await;
    let marketing = app.root("Marketing").await;
    let plan = file(&app, marketing, "Plan.md", "Hello").await;
    let mut alex = Client::connect(
        addr,
        &person(&app, "u_alex", "Alex Morgan", &everywhere()),
        "tab-alex-1",
        view(None),
    )
    .await;
    let mut sam = Client::connect(
        addr,
        &person(&app, "u_sam", "Sam Taylor", &everywhere()),
        "tab-sam-01",
        view(None),
    )
    .await;
    let room = alex.join(plan, "page").await;
    let alex_doc = seed(&mut alex, &room, "Hello").await;
    let generation = room["generation"].clone();
    sam.join(plan, "page").await;
    let sam_doc = Doc::new();
    sync(&mut sam, &sam_doc, plan).await;

    let agent = app
        .send(
            Method::PUT,
            &format!("/v1/nodes/{plan}/content?baseVersion=1"),
            Some(&app.agent_token()),
            Some("text/markdown"),
            "Hello\n\nAdded by the agent\n",
        )
        .await;
    assert_eq!(agent.status, StatusCode::OK, "{}", agent.text());
    for client in [&mut alex, &mut sam] {
        let outside = client.json_for("outside", plan).await;
        assert_eq!(outside["version"], 2);
        assert_eq!(outside["kind"], "update");
        assert_eq!(outside["by"]["agent"]["id"], "claude-code");
    }

    // Saving on the old version: merge first.
    alex.send(
        json!({ "t": "flush", "node": plan, "generation": generation, "base": 1, "text": "Mine" }),
    )
    .await;
    let conflict = alex.error().await;
    assert_eq!(
        (conflict["code"].clone(), conflict["version"].clone()),
        (json!("conflict"), json!(1))
    );

    // A tab joining now hears of it too.
    let mut dana = Client::connect(
        addr,
        &person(&app, "u_dana", "Dana Brooks", &everywhere()),
        "tab-dana-1",
        view(None),
    )
    .await;
    let joined = dana.join(plan, "page").await;
    assert_eq!(joined["version"], 1);
    assert_eq!(dana.json_for("outside", plan).await["version"], 2);

    // The writer merges; everyone gets the change, and the room moves to version 2.
    let merge = add_paragraph(&alex_doc, "Added by the agent");
    alex.send(json!({ "t": "merged", "node": plan, "generation": generation, "version": 2, "update": STANDARD.encode(&merge) }))
        .await;
    receive(&mut sam, &sam_doc, plan).await;
    assert_eq!(
        page_text(&sam_doc),
        "<paragraph>Hello</paragraph><paragraph>Added by the agent</paragraph>"
    );
    alex.send(json!({ "t": "flush", "node": plan, "generation": generation, "base": 2, "text": "Hello\n\nAdded by the agent!\n" }))
        .await;
    assert_eq!(alex.json_for("saved", plan).await["version"], 3);

    // Rewind is an outside write too.
    let restored = app
        .json(
            Method::POST,
            &format!("/v1/nodes/{plan}/restore"),
            &app.token(),
            json!({ "version": 1 }),
        )
        .await;
    assert_eq!(restored.status, StatusCode::OK, "{}", restored.text());
    let outside = sam.json_for("outside", plan).await;
    assert_eq!(
        (outside["version"].clone(), outside["kind"].clone()),
        (json!(4), json!("restore"))
    );

    // A deleted file: everyone leaves, and its snapshot goes.
    let deleted = app
        .send(
            Method::DELETE,
            &format!("/v1/nodes/{plan}"),
            Some(&app.token()),
            None,
            axum::body::Body::empty(),
        )
        .await;
    assert_eq!(deleted.status, StatusCode::NO_CONTENT);
    for client in [&mut alex, &mut sam, &mut dana] {
        assert_eq!(client.json_for("left", plan).await["reason"], "deleted");
    }
    tokio::time::sleep(Duration::from_millis(200)).await;
    let rows: i64 =
        sqlx::query_scalar("SELECT count(*) FROM storage.live_rooms WHERE node_id = $1")
            .bind(plan)
            .fetch_one(&app.db.pool)
            .await
            .unwrap();
    assert_eq!(rows, 0);
}

/// A page that was deleted with its folder and brought back is edited live again: a new document,
/// built from the last version that was saved, on the version numbers it had.
#[tokio::test]
async fn a_page_that_comes_back_is_edited_live_again() {
    let (app, addr) = start(fast()).await;
    let marketing = app.root("Marketing").await;
    let launch = id(&app.folder(&app.token(), marketing, "Launch").await["id"]);
    let plan = file(&app, launch, "Plan.md", "Hello").await;
    let mut alex = Client::connect(
        addr,
        &person(&app, "u_alex", "Alex Morgan", &everywhere()),
        "tab-alex-1",
        view(None),
    )
    .await;
    let room = alex.join(plan, "page").await;
    let doc = seed(&mut alex, &room, "Hello").await;
    let typed = type_in(&doc, 5, ", all");
    alex.send_frame(SYNC, plan, &update(typed)).await;
    alex.send(json!({ "t": "flush", "node": plan, "generation": room["generation"], "base": 1, "text": "Hello, all\n" }))
        .await;
    assert_eq!(alex.json_for("saved", plan).await["version"], 2);

    let send = async |method: Method, uri: String| {
        app.send(
            method,
            &uri,
            Some(&app.token()),
            None,
            axum::body::Body::empty(),
        )
        .await
        .status
    };
    let gone = send(Method::DELETE, format!("/v1/nodes/{launch}")).await;
    assert_eq!(gone, StatusCode::NO_CONTENT);
    assert_eq!(alex.json_for("left", plan).await["reason"], "deleted");
    let back = send(Method::POST, format!("/v1/nodes/{launch}/undelete")).await;
    assert_eq!(back, StatusCode::CREATED);

    let again = alex.join(plan, "page").await;
    assert_eq!(again["role"], "seed", "{again}");
    assert_eq!(again["version"], 2);
    assert_eq!(again["dirty"], false);
    assert_ne!(again["generation"], room["generation"]);
    let doc = seed(&mut alex, &again, "Hello, all").await;
    let typed = type_in(&doc, 10, " of you");
    alex.send_frame(SYNC, plan, &update(typed)).await;
    alex.send(json!({ "t": "flush", "node": plan, "generation": again["generation"], "base": 2, "text": "Hello, all of you\n" }))
        .await;
    assert_eq!(alex.json_for("saved", plan).await["version"], 3);
    let content = app
        .get(&format!("/v1/nodes/{plan}/content"), &app.token())
        .await;
    assert_eq!(content.text(), "Hello, all of you\n");
}

/// Words nobody had saved when their page was deleted aren't lost: the page's document waits with
/// the file, and a tab that kept its copy carries on with it.
#[tokio::test]
async fn what_nobody_saved_comes_back_with_the_page() {
    use otterflo_storage::live::snapshots;
    let (app, addr) = start(fast()).await;
    let marketing = app.root("Marketing").await;
    let plan = file(&app, marketing, "Plan.md", "Hello").await;
    let mut alex = Client::connect(
        addr,
        &person(&app, "u_alex", "Alex Morgan", &everywhere()),
        "tab-alex-1",
        view(None),
    )
    .await;
    let mut sam = Client::connect(
        addr,
        &person(&app, "u_sam", "Sam Taylor", &everywhere()),
        "tab-sam-01",
        view(None),
    )
    .await;
    let room = alex.join(plan, "page").await;
    let alex_doc = seed(&mut alex, &room, "Hello").await;
    let generation = room["generation"].clone();
    sam.join(plan, "page").await;
    let sam_doc = Doc::new();
    sync(&mut sam, &sam_doc, plan).await;
    let typed = type_in(&sam_doc, 5, ", still typing");
    sam.send_frame(SYNC, plan, &update(typed)).await;
    receive(&mut alex, &alex_doc, plan).await;

    let send = async |method: Method, uri: String| {
        app.send(
            method,
            &uri,
            Some(&app.token()),
            None,
            axum::body::Body::empty(),
        )
        .await
        .status
    };
    let gone = send(Method::DELETE, format!("/v1/nodes/{plan}")).await;
    assert_eq!(gone, StatusCode::NO_CONTENT);
    for client in [&mut alex, &mut sam] {
        assert_eq!(client.json_for("left", plan).await["reason"], "deleted");
    }
    // Nobody joins a deleted page, and the sweep leaves what it holds.
    sam.send(json!({ "t": "join", "node": plan, "kind": "page", "body": "whole" }))
        .await;
    assert_eq!(sam.error().await["code"], "not_found");
    assert_eq!(snapshots::sweep(&app.db.pool).await.unwrap(), 0);

    let back = send(Method::POST, format!("/v1/nodes/{plan}/undelete")).await;
    assert_eq!(back, StatusCode::CREATED);
    // Sam's tab, which kept its copy, and one that never had the page.
    sam.send(json!({ "t": "join", "node": plan, "kind": "page", "body": "whole", "have": { "generation": generation } }))
        .await;
    let room = sam.json_for("room", plan).await;
    assert_eq!(room["generation"], generation);
    assert_eq!(
        (&room["version"], &room["dirty"]),
        (&json!(1), &json!(true))
    );
    let mut dana = Client::connect(
        addr,
        &person(&app, "u_dana", "Dana Brooks", &everywhere()),
        "tab-dana-1",
        view(None),
    )
    .await;
    dana.join(plan, "page").await;
    let dana_doc = Doc::new();
    sync(&mut dana, &dana_doc, plan).await;
    assert_eq!(
        page_text(&dana_doc),
        "<paragraph>Hello, still typing</paragraph>"
    );
    // The first in the room saves it, as the version after the one it had, by who typed it.
    assert_eq!(sam.json_for("writer", plan).await["writer"], true);
    sam.send(json!({ "t": "flush", "node": plan, "generation": generation, "base": 1, "text": "Hello, still typing\n" }))
        .await;
    let saved = sam.json_for("saved", plan).await;
    assert_eq!(saved["version"], 2);
    assert_eq!(saved["by"]["userId"], "u_sam");
}

/// A second instance on the same database: while one holds the room, a join on the other closes
/// with 4409. After the first stops, the second loads its snapshot: the same generation, still
/// dirty, saved with createdBy from the stored editors.
#[tokio::test]
async fn a_restart_keeps_the_generation() {
    let (app, addr) = start(fast()).await;
    let marketing = app.root("Marketing").await;
    let plan = file(&app, marketing, "Plan.md", "Hello").await;
    let alex_token = person(&app, "u_alex", "Alex Morgan", &everywhere());
    let sam_token = person(&app, "u_sam", "Sam Taylor", &everywhere());
    let mut alex = Client::connect(addr, &alex_token, "tab-alex-1", view(None)).await;
    let mut sam = Client::connect(addr, &sam_token, "tab-sam-01", view(None)).await;
    let room = alex.join(plan, "page").await;
    let alex_doc = seed(&mut alex, &room, "Hello").await;
    let generation = room["generation"].as_str().unwrap().to_string();
    sam.join(plan, "page").await;
    let sam_doc = Doc::new();
    sync(&mut sam, &sam_doc, plan).await;
    let typed = type_in(&sam_doc, 5, ", unsaved");
    sam.send_frame(SYNC, plan, &update(typed)).await;
    receive(&mut alex, &alex_doc, plan).await;

    // The other instance, on the same database.
    let tokens = TokenVerifier::fixed(&app.signer.jwks_json(), ISSUER, AUDIENCE).unwrap();
    let mut other = AppState::new(
        app.db.pool.clone(),
        Arc::new(InMemory::new()),
        tokens,
        SERVICE_TOKEN,
        false,
    );
    other.live = Arc::new(Live::new(fast()));
    tokio::spawn(feed::listen(
        app.db.pool.clone(),
        other.hub.clone(),
        None,
        other.shutdown.clone(),
    ));
    let other_addr = serve(router(other.clone())).await;
    let mut elsewhere = Client::connect(other_addr, &alex_token, "tab-alex-2", view(None)).await;
    elsewhere
        .send(json!({ "t": "join", "node": plan, "kind": "page", "body": "whole" }))
        .await;
    assert_eq!(elsewhere.close_code().await, 4409);

    // The first instance stops: its rooms write their snapshots.
    app.state.shutdown.cancel();
    app.state.live.closed(Duration::from_secs(5)).await;
    assert_eq!(alex.close_code().await, 1001);
    let (dirty, editors): (bool, Value) =
        sqlx::query_as("SELECT dirty, editors FROM storage.live_rooms WHERE node_id = $1")
            .bind(plan)
            .fetch_one(&app.db.pool)
            .await
            .unwrap();
    assert!(dirty);
    assert_eq!(editors[0]["userId"], "u_sam");

    // Alex's tab, which kept its copy, carries on with the other instance.
    let mut back = Client::connect(other_addr, &alex_token, "tab-alex-1", view(None)).await;
    back.send(json!({ "t": "join", "node": plan, "kind": "page", "body": "whole", "have": { "generation": "00000000-0000-4000-8000-000000000000" } }))
        .await;
    assert_eq!(back.error().await["code"], "wrong_generation");
    back.send(json!({ "t": "join", "node": plan, "kind": "page", "body": "whole", "have": { "generation": generation } }))
        .await;
    let room = back.json_for("room", plan).await;
    assert_eq!(room["generation"], generation.as_str());
    assert_eq!(room["dirty"], true);
    assert_eq!(room["version"], 1);
    sync(&mut back, &alex_doc, plan).await;
    assert_eq!(
        page_text(&alex_doc),
        "<paragraph>Hello, unsaved</paragraph>"
    );
    assert_eq!(back.json_for("writer", plan).await["writer"], true);

    // Its writer saves right away, with createdBy from the stored editors.
    back.send(json!({ "t": "flush", "node": plan, "generation": generation, "base": 1, "text": "Hello, unsaved\n" }))
        .await;
    let saved = back.json_for("saved", plan).await;
    assert_eq!(saved["version"], 2);
    assert_eq!(saved["by"]["userId"], "u_sam");
    assert_eq!(
        saved["editors"],
        json!([{ "userId": "u_sam", "name": "Sam Taylor" }])
    );
    other.shutdown.cancel();
    other.live.closed(Duration::from_secs(5)).await;
}

/// A fresh token with fewer roots: the session leaves the rooms it can no longer read and sees
/// less of the others. A token for someone else closes the socket; one that runs out, too.
#[tokio::test]
async fn token_refresh_narrows() {
    let (app, addr) = start_with(Options {
        leeway: 0,
        live: fast(),
        ..Options::default()
    })
    .await;
    let marketing = app.root("Marketing").await;
    let finance = app.root("Finance").await;
    let plan = file(&app, marketing, "Plan.md", "Hello").await;
    let budget = file(&app, finance, "Budget.md", "Numbers").await;
    let both = [(marketing.to_string(), ALL), (finance.to_string(), ALL)];
    let mut sam = Client::connect(
        addr,
        &person(&app, "u_sam", "Sam Taylor", &both),
        "tab-sam-01",
        view(None),
    )
    .await;
    let mut dana = Client::connect(
        addr,
        &person(&app, "u_dana", "Dana Brooks", &everywhere()),
        "tab-dana-1",
        view(Some(budget)),
    )
    .await;
    let seen = sam.about(|p| p["userId"] == "u_dana").await;
    assert_eq!(seen["view"]["title"], "Budget.md");
    sam.join(plan, "presence").await;
    sam.join(budget, "page").await;

    let narrower = person(&app, "u_sam", "Sam Taylor", &[(marketing.to_string(), ALL)]);
    sam.send(json!({ "t": "token", "token": narrower })).await;
    let left = sam.json_for("left", budget).await;
    assert_eq!(left["reason"], "forbidden");
    let seen = sam
        .about(|p| p["userId"] == "u_dana" && p["view"].get("node").is_none())
        .await;
    assert_eq!(seen["view"], json!({ "activity": "files" }));
    dana.quiet("frames", Duration::from_millis(50), |_| false)
        .await;
    // Still in the room it can read.
    sam.send_frame(
        AWARENESS,
        plan,
        &awareness(&[(5, 1, json!({ "user": { "userId": "u_sam" } }))]),
    )
    .await;
    sam.quiet(
        "error",
        Duration::from_millis(200),
        |m| matches!(m, Message::Text(t) if text_type(t) == "error"),
    )
    .await;

    // A bad token is refused; the old one holds.
    sam.send(json!({ "t": "token", "token": "garbage" })).await;
    assert_eq!(sam.error().await["code"], "invalid");
    // Someone else's: the socket closes.
    sam.send(
        json!({ "t": "token", "token": person(&app, "u_alex", "Alex Morgan", &everywhere()) }),
    )
    .await;
    assert_eq!(sam.close_code().await, 4403);

    // A token that runs out with no fresh one: 4401.
    let mut spec = app.spec();
    spec.ttl_secs = 2;
    let short = app.signer.mint(&spec).unwrap();
    let mut brief = Client::connect(addr, &short, "tab-brief-1", view(None)).await;
    assert_eq!(brief.close_code().await, 4401);
}

/// The limits and close codes of `contracts/live.md`.
#[tokio::test]
async fn limits_and_close_codes() {
    let mut live = fast();
    live.timings.hello = Duration::from_millis(600);
    live.limits = Limits {
        rooms_per_session: 2,
        sessions_per_room: 2,
        page_bytes: 64,
        state_bytes: 2048,
        ..Limits::default()
    };
    live.rates = Rates {
        awareness: Rate::new(2.0, 2.0),
        ..Rates::default()
    };
    let (app, addr) = start(live).await;
    let marketing = app.root("Marketing").await;
    let plan = file(&app, marketing, "Plan.md", "Hello").await;
    let notes = file(&app, marketing, "Notes.md", "Notes").await;
    let photo = file(&app, marketing, "Photo.png", "png").await;
    let long = file(&app, marketing, "Long.md", &"x".repeat(100)).await;
    let token = app.token();

    // Before hello: nothing within the time, something else, or a bad hello.
    assert_eq!(close_code(&mut open(addr, &token).await).await, 4400);
    let mut early = open(addr, &token).await;
    early
        .send(Message::text(
            json!({ "t": "join", "node": plan, "kind": "presence" }).to_string(),
        ))
        .await
        .unwrap();
    assert_eq!(close_code(&mut early).await, 4400);
    let mut bad = open(addr, &token).await;
    bad.send(Message::text(json!({ "t": "hello", "tab": "x", "app": "web", "state": "active", "view": { "activity": "files" } }).to_string()))
        .await
        .unwrap();
    assert_eq!(close_code(&mut bad).await, 4400);

    // Tokens: none or a bad one, 4401; an agent's, 4403.
    let (mut none, _) = tokio_tungstenite::connect_async(format!("ws://{addr}/v1/live"))
        .await
        .unwrap();
    assert_eq!(close_code(&mut none).await, 4401);
    assert_eq!(close_code(&mut open(addr, "garbage").await).await, 4401);
    assert_eq!(
        close_code(&mut open(addr, &app.agent_token()).await).await,
        4403
    );

    let mut alex = Client::connect(
        addr,
        &person(&app, "u_alex", "Alex Morgan", &everywhere()),
        "tab-alex-1",
        view(None),
    )
    .await;
    // Unknown messages are ignored; ones that don't validate get `invalid`.
    alex.send(json!({ "t": "wave" })).await;
    alex.send(json!({ "t": "join", "node": "not-a-uuid", "kind": "page" }))
        .await;
    assert_eq!(alex.error().await["code"], "invalid");

    // Pages are markdown files of at most pageBytes.
    alex.send(json!({ "t": "join", "node": photo, "kind": "page", "body": "whole" }))
        .await;
    assert_eq!(alex.error().await["code"], "not_page");
    alex.send(json!({ "t": "join", "node": long, "kind": "page", "body": "whole" }))
        .await;
    assert_eq!(alex.error().await["code"], "not_page");
    alex.send(json!({ "t": "join", "node": Uuid::new_v4(), "kind": "presence" }))
        .await;
    assert_eq!(alex.error().await["code"], "not_found");

    // At most two rooms here.
    alex.join(photo, "presence").await;
    let room = alex.join(plan, "page").await;
    alex.send(json!({ "t": "join", "node": notes, "kind": "presence" }))
        .await;
    assert_eq!(alex.error().await["code"], "too_many_rooms");

    // At most two sessions a room; the first joiner set the body.
    let mut sam = Client::connect(
        addr,
        &person(&app, "u_sam", "Sam Taylor", &everywhere()),
        "tab-sam-01",
        view(None),
    )
    .await;
    sam.send(json!({ "t": "join", "node": plan, "kind": "page", "body": "description" }))
        .await;
    assert_eq!(sam.error().await["code"], "body_mismatch");
    sam.join(plan, "presence").await;
    let mut dana = Client::connect(
        addr,
        &person(&app, "u_dana", "Dana Brooks", &everywhere()),
        "tab-dana-1",
        view(None),
    )
    .await;
    dana.send(json!({ "t": "join", "node": plan, "kind": "presence" }))
        .await;
    assert_eq!(dana.error().await["code"], "room_full");

    // Past stateBytes, the page stops taking edits.
    let generation = room["generation"].as_str().unwrap();
    let big = built(&"y".repeat(4096), generation, 1);
    alex.send(json!({ "t": "seed", "node": plan, "generation": generation, "update": STANDARD.encode(whole(&big)) }))
        .await;
    assert_eq!(alex.json_for("left", plan).await["reason"], "too_large");

    // Too many awareness frames: rate_limited, then 4429.
    for clock in 1..=4 {
        dana.send_frame(
            AWARENESS,
            photo,
            &awareness(&[(7, clock, json!({ "user": { "userId": "u_dana" } }))]),
        )
        .await;
    }
    // Dana isn't in that room: the first two are refused, the third is over the rate.
    assert_eq!(dana.error().await["code"], "invalid");
    assert_eq!(dana.error().await["code"], "invalid");
    assert_eq!(dana.error().await["code"], "rate_limited");
    assert_eq!(dana.close_code().await, 4429);
}

/// With `LIVE=off` the route answers 404 before upgrading.
#[tokio::test]
async fn live_off_answers_404() {
    let live = LiveConfig {
        enabled: false,
        ..LiveConfig::default()
    };
    let (app, addr) = start(live).await;
    let response = app.get("/v1/live", &app.token()).await;
    assert_eq!(response.status, StatusCode::NOT_FOUND);
    assert_eq!(response.error_code(), "not_found");
    let mut request = format!("ws://{addr}/v1/live")
        .into_client_request()
        .unwrap();
    request.headers_mut().insert(
        SEC_WEBSOCKET_PROTOCOL,
        HeaderValue::from_str(&format!("otterflo.live, bearer.{}", app.token())).unwrap(),
    );
    match tokio_tungstenite::connect_async(request).await {
        Err(tokio_tungstenite::tungstenite::Error::Http(response)) => {
            assert_eq!(response.status(), StatusCode::NOT_FOUND)
        }
        other => panic!("expected 404, got {other:?}"),
    }
}

/// The rows behind rooms: one host holds a lease at a time, writes need the lease, and the sweep
/// keeps what the contract keeps.
#[tokio::test]
async fn snapshot_rows_lease_and_sweep() {
    use otterflo_storage::live::snapshots::{self, Snapshot};
    let (app, _addr) = start(fast()).await;
    let pool = &app.db.pool;
    let marketing = app.root("Marketing").await;
    let lease = Duration::from_secs(30);
    let ws = app.workspace_id;

    // One host at a time; the holder renews; a released lease goes to whoever asks.
    let plan = file(&app, marketing, "Plan.md", "Hello").await;
    let held = snapshots::take_lease(pool, plan, ws, "a:4303", lease, 1, "whole")
        .await
        .unwrap()
        .expect("a new room's lease");
    assert!(held.state.is_none() && held.generation.is_none());
    assert!(
        snapshots::take_lease(pool, plan, ws, "b:4303", lease, 1, "whole")
            .await
            .unwrap()
            .is_none()
    );
    let until = snapshots::renew(pool, plan, "a:4303", lease)
        .await
        .unwrap()
        .expect("the holder renews");
    assert!(until >= held.lease_until);
    assert!(
        snapshots::renew(pool, plan, "b:4303", lease)
            .await
            .unwrap()
            .is_none()
    );
    let generation = Uuid::new_v4();
    let written = |host: &'static str| {
        snapshots::write(
            pool,
            plan,
            host,
            Snapshot {
                generation: Some(generation),
                version: 3,
                body: "whole",
                state: Some(b"\x00\x00"),
                dirty: true,
                editors: &[],
                closed: true,
            },
        )
    };
    assert!(written("a:4303").await.unwrap());
    assert!(!written("b:4303").await.unwrap());
    // A release with a stale lease changes nothing; with the current one, the room is free.
    snapshots::release(
        pool,
        plan,
        "a:4303",
        held.lease_until - chrono::Duration::seconds(1),
    )
    .await
    .unwrap();
    assert!(
        snapshots::take_lease(pool, plan, ws, "b:4303", lease, 1, "whole")
            .await
            .unwrap()
            .is_none()
    );
    snapshots::release(pool, plan, "a:4303", until)
        .await
        .unwrap();
    let taken = snapshots::take_lease(pool, plan, ws, "b:4303", lease, 1, "whole")
        .await
        .unwrap()
        .expect("a released room");
    assert_eq!(
        (taken.generation, taken.version, taken.dirty),
        (Some(generation), 3, true)
    );

    // The sweep: clean rooms a day after closing, dirty ones after 30 days, unseeded rows and
    // deleted files' clean ones once nobody holds them, never a held room.
    let mut rows = Vec::new();
    for (name, state, dirty, closed_ago, held) in [
        ("clean-old.md", true, false, "25 hours", false),
        ("clean-new.md", true, false, "1 hour", false),
        ("dirty-old.md", true, true, "25 hours", false),
        ("dirty-older.md", true, true, "31 days", false),
        ("unseeded.md", false, false, "1 minute", false),
        ("held.md", true, false, "40 days", true),
    ] {
        let node = file(&app, marketing, name, "x").await;
        sqlx::query(
            "INSERT INTO storage.live_rooms (node_id, workspace_id, generation, version, body, state, dirty, host, \
                 lease_until, updated_at, closed_at) \
             VALUES ($1, $2, CASE WHEN $3 THEN gen_random_uuid() END, 1, 'whole', CASE WHEN $3 THEN '\\x0000'::bytea END, \
                 $4, 'a:4303', CASE WHEN $6 THEN now() + interval '30 seconds' END, now() - $5::interval, now() - $5::interval)",
        )
        .bind(node)
        .bind(ws)
        .bind(state)
        .bind(dirty)
        .bind(closed_ago)
        .bind(held)
        .execute(pool)
        .await
        .unwrap();
        rows.push((name, node));
    }
    for (name, dirty) in [("deleted.md", false), ("deleted-dirty.md", true)] {
        let gone = file(&app, marketing, name, "x").await;
        sqlx::query(
            "INSERT INTO storage.live_rooms (node_id, workspace_id, generation, version, body, state, dirty, closed_at) \
             VALUES ($1, $2, gen_random_uuid(), 1, 'whole', '\\x0000'::bytea, $3, now())",
        )
        .bind(gone)
        .bind(ws)
        .bind(dirty)
        .execute(pool)
        .await
        .unwrap();
        let deleted = app
            .send(
                Method::DELETE,
                &format!("/v1/nodes/{gone}"),
                Some(&app.token()),
                None,
                axum::body::Body::empty(),
            )
            .await;
        assert_eq!(deleted.status, StatusCode::NO_CONTENT);
        rows.push((name, gone));
    }

    assert_eq!(snapshots::sweep(pool).await.unwrap(), 4);
    let mut kept: Vec<&str> = Vec::new();
    for (name, node) in &rows {
        let there: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM storage.live_rooms WHERE node_id = $1)",
        )
        .bind(node)
        .fetch_one(pool)
        .await
        .unwrap();
        if there {
            kept.push(name);
        }
    }
    assert_eq!(
        kept,
        [
            "clean-new.md",
            "dirty-old.md",
            "held.md",
            "deleted-dirty.md"
        ]
    );
}

// ---------------------------------------------------------------------------------------------
// The security review's findings (each test fails without its fix)
// ---------------------------------------------------------------------------------------------

/// The page a security review's crafted update was made against: two clients' paragraphs,
/// headings, a map and a text, merged.
fn crafted_against() -> Vec<u8> {
    let one = |client: u64, who: &str| {
        let doc = Doc::with_client_id(client);
        let page = doc.get_or_insert_xml_fragment("page");
        let meta = doc.get_or_insert_map("meta");
        let text = doc.get_or_insert_text("t");
        {
            let mut txn = doc.transact_mut();
            let paragraph = page.insert(&mut txn, 0, XmlElementPrelim::empty("paragraph"));
            let words = paragraph.insert(
                &mut txn,
                0,
                XmlTextPrelim::new(format!("hello {who} world")),
            );
            words.insert(&mut txn, 2, "zz");
            words.remove_range(&mut txn, 1, 3);
            meta.insert(&mut txn, "generation", format!("g-{who}"));
            meta.insert(&mut txn, "n", 3);
            text.insert(&mut txn, 0, "abcdef");
            text.remove_range(&mut txn, 2, 2);
            let heading = page.insert(&mut txn, 1, XmlElementPrelim::empty("heading"));
            heading.insert_attribute(&mut txn, "level", "2");
        }
        whole(&doc)
    };
    let merged = Doc::new();
    apply(&merged, &one(11, "a"));
    apply(&merged, &one(22, "b"));
    whole(&merged)
}

/// 152 bytes that decode, wait on changes the page doesn't have, and made yrs 0.28.2 panic the
/// next time the room encoded its document (a step 2, a snapshot).
const CRAFTED: &str = "010d0b000701047061670a030970617261677261706807000b000604000b010168810b0201840b030b6c6c6f206120776f726c64c1fe0b6172616772030b04022801046d6574610a67656e65726174696f6e017703672d612801046d657461016e017d0304010174026162810b1402840b16026566870b00030706656164696e6728000b19056c6576656c01770132010b0303010f021502";

fn unhex(text: &str) -> Vec<u8> {
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap())
        .collect()
}

/// Finding 1: a crafted update never takes the room down. Its waiting part is refused, and the
/// room answers step 1, writes its snapshot and takes new sessions as before.
#[tokio::test]
async fn a_crafted_update_never_breaks_the_room() {
    let (app, addr) = start(fast()).await;
    let marketing = app.root("Marketing").await;
    let plan = file(&app, marketing, "Plan.md", "hello").await;
    let mut alex = Client::connect(
        addr,
        &person(&app, "u_alex", "Alex Morgan", &everywhere()),
        "tab-alex-1",
        view(None),
    )
    .await;
    let room = alex.join(plan, "page").await;
    let generation = room["generation"].clone();
    let page = crafted_against();
    alex.send(json!({ "t": "seed", "node": plan, "generation": generation, "update": STANDARD.encode(&page) }))
        .await;
    assert_eq!(alex.json_for("room", plan).await["seeding"], false);
    let alex_doc = Doc::new();
    sync(&mut alex, &alex_doc, plan).await;

    alex.send_frame(SYNC, plan, &update(unhex(CRAFTED))).await;
    assert_eq!(alex.error().await["code"], "invalid");

    // A new session joins and syncs; a member asks for everything again.
    let mut sam = Client::connect(
        addr,
        &person(&app, "u_sam", "Sam Taylor", &everywhere()),
        "tab-sam-01",
        view(None),
    )
    .await;
    sam.join(plan, "page").await;
    let sam_doc = Doc::new();
    sync(&mut sam, &sam_doc, plan).await;
    assert_eq!(whole(&sam_doc), whole(&alex_doc));
    alex.send_frame(SYNC, plan, &step1(&Doc::new())).await;
    let answer = alex.frame(SYNC, plan).await;
    assert!(matches!(
        SyncMessage::decode_v1(&answer).unwrap(),
        SyncMessage::SyncStep2(_)
    ));
    // Edits still pass, and the snapshot is written.
    let typed = type_in(&alex_doc, 0, "Still ");
    alex.send_frame(SYNC, plan, &update(typed)).await;
    receive(&mut sam, &sam_doc, plan).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let (stored,): (Vec<u8>,) =
        sqlx::query_as("SELECT state FROM storage.live_rooms WHERE node_id = $1")
            .bind(plan)
            .fetch_one(&app.db.pool)
            .await
            .unwrap();
    let reloaded = Doc::new();
    apply(&reloaded, &stored);
    assert_eq!(page_text(&reloaded), page_text(&alex_doc));
}

/// Finding 2: a session that stops reading is dropped once it falls behind, rather than holding
/// frames and blocking its pings and token checks.
#[tokio::test]
async fn a_session_that_stops_reading_is_dropped() {
    let mut live = fast();
    live.limits.queued_bytes = 256 * 1024;
    live.limits.state_bytes = 64 * 1024 * 1024;
    live.limits.workspace_page_memory = 4 << 30;
    live.limits.instance_page_memory = 4 << 30;
    live.timings.write_timeout = Duration::from_millis(500);
    let (app, addr) = start(live).await;
    let marketing = app.root("Marketing").await;
    let plan = file(&app, marketing, "Plan.md", "Hello").await;
    let mut alex = Client::connect(
        addr,
        &person(&app, "u_alex", "Alex Morgan", &everywhere()),
        "tab-alex-1",
        view(None),
    )
    .await;
    let mut sam = Client::connect(
        addr,
        &person(&app, "u_sam", "Sam Taylor", &everywhere()),
        "tab-sam-01",
        view(None),
    )
    .await;
    let sam_session = sam.session.clone();
    let room = alex.join(plan, "page").await;
    let alex_doc = seed(&mut alex, &room, "Hello").await;
    sam.join(plan, "page").await;
    let sam_doc = Doc::new();
    sync(&mut sam, &sam_doc, plan).await;

    // Sam reads nothing more; Alex types 24 MiB.
    for _ in 0..24 {
        let typed = type_in(&alex_doc, 0, &"x".repeat(1024 * 1024));
        alex.send_frame(SYNC, plan, &update(typed)).await;
    }
    alex.about(|p| p["session"] == sam_session.as_str() && p["state"] == "reconnecting")
        .await;
    drop(sam);
}

/// Findings 2 and N3: a person's sockets are capped. Page rooms and presence rooms count apart,
/// each with the workspace's own cap (empty ones close early to make way), and one person holds
/// at most a fair share of the page rooms.
#[tokio::test]
async fn sockets_and_rooms_are_capped() {
    let mut live = fast();
    live.limits.sockets_per_person = 2;
    live.limits.page_rooms_per_person = 1;
    live.limits.page_rooms_per_workspace = 2;
    live.limits.presence_rooms_per_workspace = 3;
    let (app, addr) = start(live).await;
    let marketing = app.root("Marketing").await;
    let mut files = Vec::new();
    for name in ["A.md", "B.md", "C.md", "D.md", "P1.md", "P2.md", "P3.md"] {
        files.push(file(&app, marketing, name, "x").await);
    }
    let [a, b, c, d, p1, p2, p3] = files[..] else {
        unreachable!()
    };
    let alex_token = person(&app, "u_alex", "Alex Morgan", &everywhere());
    let mut alex = Client::connect(addr, &alex_token, "tab-alex-1", view(None)).await;
    let _second = Client::connect(addr, &alex_token, "tab-alex-2", view(None)).await;
    assert_eq!(
        close_code(&mut open_hello(addr, &alex_token, "tab-alex-3").await).await,
        1013
    );

    // One page room is Alex's share; presence rooms count apart.
    alex.join(a, "page").await;
    alex.send(json!({ "t": "join", "node": b, "kind": "page", "body": "whole" }))
        .await;
    assert_eq!(alex.error().await["code"], "too_many_rooms");
    alex.join(p1, "presence").await;
    alex.join(p2, "presence").await;

    // The workspace's two page rooms in use: a third waits, then gives up.
    let mut sam = Client::connect(
        addr,
        &person(&app, "u_sam", "Sam Taylor", &everywhere()),
        "tab-sam-01",
        view(None),
    )
    .await;
    sam.join(b, "page").await;
    let mut dana = Client::connect(
        addr,
        &person(&app, "u_dana", "Dana Brooks", &everywhere()),
        "tab-dana-1",
        view(None),
    )
    .await;
    dana.send(json!({ "t": "join", "node": d, "kind": "page", "body": "whole" }))
        .await;
    assert_eq!(dana.error().await["code"], "too_many_rooms");
    // Three presence rooms in use: a fourth gives up too.
    dana.join(c, "presence").await;
    dana.send(json!({ "t": "join", "node": p3, "kind": "presence" }))
        .await;
    assert_eq!(dana.error().await["code"], "too_many_rooms");
    // A presence room loading its page counts against the page rooms as well.
    dana.send(json!({ "t": "join", "node": c, "kind": "page", "body": "whole" }))
        .await;
    assert_eq!(dana.error().await["code"], "too_many_rooms");

    // Once a page room is empty, it closes early and that one opens.
    sam.send(json!({ "t": "leave", "node": b })).await;
    assert_eq!(dana.join(c, "page").await["kind"], "page");
}

/// Opens a socket and says hello, for a connection the server may refuse after it.
async fn open_hello(addr: SocketAddr, token: &str, tab: &str) -> Socket {
    let mut socket = open(addr, token).await;
    socket
        .send(Message::text(
            json!({ "t": "hello", "tab": tab, "app": "web", "state": "active", "view": { "activity": "files" } })
                .to_string(),
        ))
        .await
        .unwrap();
    socket
}

/// Finding 2: a workspace's pages share a memory budget, charged at about 30 times their state
/// (what typed text can cost in memory); a page that takes it past the budget stops taking
/// edits.
#[tokio::test]
async fn pages_share_a_memory_budget() {
    let mut live = fast();
    // Each page's state is about 5 KB, charged at HEAP_PER_STATE_BYTE: a budget of one and a
    // half pages' charge, so one fits and two don't.
    live.limits.workspace_page_memory = 5 * 1024 * HEAP_PER_STATE_BYTE * 3 / 2;
    let (app, addr) = start(live).await;
    let marketing = app.root("Marketing").await;
    let one = file(&app, marketing, "One.md", "1").await;
    let two = file(&app, marketing, "Two.md", "2").await;
    let mut alex = Client::connect(
        addr,
        &person(&app, "u_alex", "Alex Morgan", &everywhere()),
        "tab-alex-1",
        view(None),
    )
    .await;
    let room = alex.join(one, "page").await;
    seed(&mut alex, &room, &"a".repeat(5000)).await;
    let room = alex.join(two, "page").await;
    let generation = room["generation"].as_str().unwrap();
    let big = built(&"b".repeat(5000), generation, 1);
    alex.send(json!({ "t": "seed", "node": two, "generation": generation, "update": STANDARD.encode(whole(&big)) }))
        .await;
    assert_eq!(alex.json_for("left", two).await["reason"], "too_large");
}

/// Finding 3: a room writes its snapshot when it changed, not every time its last session
/// leaves, so leaving and joining again doesn't write the page over and over.
#[tokio::test]
async fn leaving_writes_only_what_changed() {
    let (app, addr) = start(fast()).await;
    let marketing = app.root("Marketing").await;
    let plan = file(&app, marketing, "Plan.md", "Hello").await;
    let mut alex = Client::connect(
        addr,
        &person(&app, "u_alex", "Alex Morgan", &everywhere()),
        "tab-alex-1",
        view(None),
    )
    .await;
    let room = alex.join(plan, "page").await;
    let generation = room["generation"].clone();
    seed(&mut alex, &room, "Hello").await;
    tokio::time::sleep(Duration::from_millis(400)).await;
    let written = || async {
        let (at,): (chrono::DateTime<chrono::Utc>,) =
            sqlx::query_as("SELECT updated_at FROM storage.live_rooms WHERE node_id = $1")
                .bind(plan)
                .fetch_one(&app.db.pool)
                .await
                .unwrap();
        at
    };
    let before = written().await;
    for _ in 0..5 {
        alex.send(json!({ "t": "leave", "node": plan })).await;
        alex.send(json!({ "t": "join", "node": plan, "kind": "page", "body": "whole", "have": { "generation": generation } }))
            .await;
        alex.json_for("room", plan).await;
    }
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert_eq!(written().await, before);
}

/// Finding 4: when a join finds the file in another root, the room checks everyone in it again,
/// even with no move event (here, an instance that hears no change events at all).
#[tokio::test]
async fn a_room_rechecks_everyone_when_its_file_moves() {
    let app = TestApp::with(Options {
        live: fast(),
        ..Options::default()
    })
    .await;
    let marketing = app.root("Marketing").await;
    let private = uuid::Builder::from_custom_bytes(*Uuid::new_v4().as_bytes()).into_uuid();
    let made = app
        .internal(
            Method::POST,
            &format!("/internal/v1/workspaces/{}/roots", app.workspace_id),
            json!({ "rootId": private, "name": "My files", "private": true }),
        )
        .await;
    assert_eq!(made.status, StatusCode::CREATED, "{}", made.text());
    let plan = file(&app, marketing, "Plan.md", "Hello").await;

    // An instance without the change listener: only its rooms' own lookups see the move.
    let tokens = TokenVerifier::fixed(&app.signer.jwks_json(), ISSUER, AUDIENCE).unwrap();
    let mut quiet = AppState::new(
        app.db.pool.clone(),
        Arc::new(InMemory::new()),
        tokens,
        SERVICE_TOKEN,
        false,
    );
    quiet.live = Arc::new(Live::new(fast()));
    let addr = serve(router(quiet.clone())).await;

    let alex_token = person(
        &app,
        "u_alex",
        "Alex Morgan",
        &[("*".into(), ALL), (private.to_string(), ALL)],
    );
    let mut alex = Client::connect(addr, &alex_token, "tab-alex-1", view(None)).await;
    let mut sam = Client::connect(
        addr,
        &person(&app, "u_sam", "Sam Taylor", &everywhere()),
        "tab-sam-01",
        view(None),
    )
    .await;
    let room = alex.join(plan, "page").await;
    seed(&mut alex, &room, "Hello").await;
    sam.join(plan, "page").await;

    // Into Alex's private root; Sam's "*" never reaches it.
    let mut spec = app.spec();
    spec.roots = [
        ("*".to_string(), ALL.iter().map(|a| a.to_string()).collect()),
        (
            private.to_string(),
            ALL.iter().map(|a| a.to_string()).collect(),
        ),
    ]
    .into();
    let mover = app.signer.mint(&spec).unwrap();
    let ticket = app.ticket(plan, marketing, private, private);
    let moved = app.move_node(&mover, plan, private, Some(&ticket)).await;
    assert_eq!(moved.status, StatusCode::OK, "{}", moved.text());

    alex.send(json!({ "t": "join", "node": plan, "kind": "page", "body": "whole", "have": { "generation": room["generation"] } }))
        .await;
    assert_eq!(alex.json_for("room", plan).await["readOnly"], false);
    assert_eq!(sam.json_for("left", plan).await["reason"], "forbidden");
    quiet.shutdown.cancel();
}

/// Finding 5: every frame counts against a rate: unknown messages, ones that don't parse, and
/// binary frames on no channel.
#[tokio::test]
async fn every_frame_counts_against_a_rate() {
    let mut live = fast();
    live.rates = Rates {
        other: Rate::new(1.0, 3.0),
        ..Rates::default()
    };
    let (app, addr) = start(live).await;
    let mut alex = Client::connect(
        addr,
        &person(&app, "u_alex", "Alex Morgan", &everywhere()),
        "tab-alex-1",
        view(None),
    )
    .await;
    alex.send(json!({ "t": "wave" })).await;
    alex.socket.send(Message::text("not json")).await.unwrap();
    alex.socket
        .send(Message::binary(vec![9u8; 20]))
        .await
        .unwrap();
    alex.send(json!({ "t": "wave" })).await;
    assert_eq!(alex.json("error").await["code"], "invalid");
    assert_eq!(alex.json("error").await["code"], "invalid");
    assert_eq!(alex.json("error").await["code"], "rate_limited");
    assert_eq!(alex.close_code().await, 4429);
}

/// Finding 6: a session that may only read never starts an idle page over with another body.
#[tokio::test]
async fn a_reader_never_restarts_a_page() {
    let (app, addr) = start(fast()).await;
    let marketing = app.root("Marketing").await;
    let plan = file(&app, marketing, "Plan.md", "Hello").await;
    let alex_token = person(&app, "u_alex", "Alex Morgan", &everywhere());
    let mut alex = Client::connect(addr, &alex_token, "tab-alex-1", view(None)).await;
    let room = alex.join(plan, "page").await;
    let generation = room["generation"].clone();
    seed(&mut alex, &room, "Hello").await;
    alex.send(json!({ "t": "leave", "node": plan })).await;

    let mut dana = Client::connect(
        addr,
        &person(
            &app,
            "u_dana",
            "Dana Brooks",
            &[(marketing.to_string(), READ)],
        ),
        "tab-dana-1",
        view(None),
    )
    .await;
    dana.send(json!({ "t": "join", "node": plan, "kind": "page", "body": "description" }))
        .await;
    assert_eq!(dana.error().await["code"], "body_mismatch");
    alex.send(json!({ "t": "join", "node": plan, "kind": "page", "body": "whole", "have": { "generation": generation } }))
        .await;
    let back = alex.json_for("room", plan).await;
    assert_eq!(
        (back["generation"].clone(), back["seeding"].clone()),
        (generation, json!(false))
    );
}

/// Finding 8: an awareness entry may name only its own session.
#[tokio::test]
async fn awareness_names_only_its_own_session() {
    let (app, addr) = start(fast()).await;
    let marketing = app.root("Marketing").await;
    let design = file(&app, marketing, "Home.design.json", "{}").await;
    let mut alex = Client::connect(
        addr,
        &person(&app, "u_alex", "Alex Morgan", &everywhere()),
        "tab-alex-1",
        view(None),
    )
    .await;
    let mut sam = Client::connect(
        addr,
        &person(&app, "u_sam", "Sam Taylor", &everywhere()),
        "tab-sam-01",
        view(None),
    )
    .await;
    alex.join(design, "presence").await;
    sam.join(design, "presence").await;
    let posing =
        json!({ "user": { "userId": "u_alex", "name": "Alex Morgan" }, "session": sam.session });
    alex.send_frame(AWARENESS, design, &awareness(&[(21, 1, posing)]))
        .await;
    sam.quiet("awareness", Duration::from_millis(300), |m| {
        matches!(m, Message::Binary(_))
    })
    .await;
    let own =
        json!({ "user": { "userId": "u_alex", "name": "Alex Morgan" }, "session": alex.session });
    alex.send_frame(AWARENESS, design, &awareness(&[(22, 1, own)]))
        .await;
    sam.frame(AWARENESS, design).await;
}

/// N1: a move (or a delete) reaches a room even when its inbox stays full past the change
/// follower's wait: the room looks its file up again on its next tick.
#[tokio::test]
async fn a_move_reaches_a_busy_room() {
    let mut live = fast();
    live.limits.room_inbox = 4;
    live.timings.dispatch_wait = Duration::from_millis(50);
    let (app, addr) = start(live).await;
    let marketing = app.root("Marketing").await;
    let private = uuid::Builder::from_custom_bytes(*Uuid::new_v4().as_bytes()).into_uuid();
    let made = app
        .internal(
            Method::POST,
            &format!("/internal/v1/workspaces/{}/roots", app.workspace_id),
            json!({ "rootId": private, "name": "My files", "private": true }),
        )
        .await;
    assert_eq!(made.status, StatusCode::CREATED, "{}", made.text());
    let plan = file(&app, marketing, "Plan.md", "Hello").await;
    let alex_token = person(
        &app,
        "u_alex",
        "Alex Morgan",
        &[("*".into(), ALL), (private.to_string(), ALL)],
    );
    let mut alex = Client::connect(addr, &alex_token, "tab-alex-1", view(None)).await;
    let mut sam = Client::connect(
        addr,
        &person(&app, "u_sam", "Sam Taylor", &everywhere()),
        "tab-sam-01",
        view(None),
    )
    .await;
    let room = alex.join(plan, "page").await;
    let alex_doc = seed(&mut alex, &room, "Hello").await;
    sam.join(plan, "page").await;
    let sam_doc = Doc::new();
    sync(&mut sam, &sam_doc, plan).await;

    // The database stalls the room's next snapshot, and its inbox fills behind it.
    let mut stall = app.db.pool.begin().await.unwrap();
    sqlx::query("LOCK TABLE storage.live_rooms IN ACCESS EXCLUSIVE MODE")
        .execute(&mut *stall)
        .await
        .unwrap();
    let typed = type_in(&alex_doc, 0, "Busy ");
    alex.send_frame(SYNC, plan, &update(typed)).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    for clock in 1..=12 {
        let state = json!({ "user": { "userId": "u_alex" } });
        alex.send_frame(AWARENESS, plan, &awareness(&[(31, clock, state)]))
            .await;
    }
    tokio::time::sleep(Duration::from_millis(200)).await;

    // Meanwhile the file moves into Alex's private root, out of Sam's reach.
    let mut spec = app.spec();
    let all: Vec<String> = ALL.iter().map(|a| a.to_string()).collect();
    spec.roots = [("*".to_string(), all.clone()), (private.to_string(), all)].into();
    let mover = app.signer.mint(&spec).unwrap();
    let ticket = app.ticket(plan, marketing, private, private);
    let moved = app.move_node(&mover, plan, private, Some(&ticket)).await;
    assert_eq!(moved.status, StatusCode::OK, "{}", moved.text());
    tokio::time::sleep(Duration::from_millis(300)).await;
    stall.rollback().await.unwrap();

    assert_eq!(sam.json_for("left", plan).await["reason"], "forbidden");
}

/// N2: a session closed for its token leaves its rooms first, so none of the edits made after
/// the close reach it, even while it reads slowly through what was queued before.
#[tokio::test]
async fn a_closed_session_gets_no_edits_made_after() {
    let mut live = fast();
    live.limits.queued_bytes = 64 * 1024 * 1024;
    live.limits.state_bytes = 64 * 1024 * 1024;
    live.limits.workspace_page_memory = 4 << 30;
    live.limits.instance_page_memory = 4 << 30;
    let (app, addr) = start_with(Options {
        leeway: 0,
        live,
        ..Options::default()
    })
    .await;
    let marketing = app.root("Marketing").await;
    let plan = file(&app, marketing, "Plan.md", "Hello").await;
    let mut alex = Client::connect(
        addr,
        &person(&app, "u_alex", "Alex Morgan", &everywhere()),
        "tab-alex-1",
        view(None),
    )
    .await;
    let room = alex.join(plan, "page").await;
    let alex_doc = seed(&mut alex, &room, "Hello").await;
    let minted = tokio::time::Instant::now();
    let mut spec = app.spec();
    spec.user_id = "u_sam".into();
    spec.name = "Sam Taylor".into();
    spec.ttl_secs = 2;
    let mut sam = Client::connect(
        addr,
        &app.signer.mint(&spec).unwrap(),
        "tab-sam-01",
        view(None),
    )
    .await;
    sam.join(plan, "page").await;
    let sam_doc = Doc::new();
    sync(&mut sam, &sam_doc, plan).await;

    // Sam stops reading; Alex types 16 MiB before Sam's token runs out, then more after.
    for n in 0..16 {
        let typed = type_in(
            &alex_doc,
            0,
            &format!("BEFORE{n}{}", "x".repeat(1024 * 1024)),
        );
        alex.send_frame(SYNC, plan, &update(typed)).await;
    }
    tokio::time::sleep_until(minted + Duration::from_secs(3)).await;
    for n in 0..10 {
        let typed = type_in(&alex_doc, 0, &format!("AFTER{n}"));
        alex.send_frame(SYNC, plan, &update(typed)).await;
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    tokio::time::sleep_until(minted + Duration::from_secs(4)).await;

    // Everything Sam gets now came before the close.
    let mut frames = 0;
    loop {
        match tokio::time::timeout(Duration::from_secs(10), sam.socket.next()).await {
            Ok(Some(Ok(Message::Binary(data)))) => {
                frames += 1;
                assert!(
                    !data.windows(5).any(|w| w == b"AFTER"),
                    "an edit made after the close reached the session"
                );
            }
            Ok(Some(Ok(Message::Close(_)))) | Ok(Some(Err(_))) | Ok(None) => break,
            Ok(Some(Ok(_))) => {}
            Err(_) => panic!("the session didn't end"),
        }
    }
    assert!(frames > 0, "Sam got none of what came before");
}

/// Finding 5: pongs count against a rate too.
#[tokio::test]
async fn pongs_count_against_a_rate() {
    let mut live = fast();
    live.rates = Rates {
        other: Rate::new(1.0, 2.0),
        ..Rates::default()
    };
    let (app, addr) = start(live).await;
    let mut alex = Client::connect(
        addr,
        &person(&app, "u_alex", "Alex Morgan", &everywhere()),
        "tab-alex-1",
        view(None),
    )
    .await;
    for _ in 0..3 {
        alex.socket
            .send(Message::Pong(bytes::Bytes::from_static(b"x")))
            .await
            .unwrap();
    }
    assert_eq!(alex.json("error").await["code"], "rate_limited");
    assert_eq!(alex.close_code().await, 4429);
}

/// A page of a private root shared with someone (contracts/person-shares.md): a view share joins
/// read only, an edit share joins to write, and the rest of the root isn't there for them.
#[tokio::test]
async fn shared_items_join_at_their_level() {
    let (app, addr) = start(fast()).await;
    let mine = uuid::Builder::from_custom_bytes(*Uuid::new_v4().as_bytes()).into_uuid();
    let made = app
        .internal(
            Method::POST,
            &format!("/internal/v1/workspaces/{}/roots", app.workspace_id),
            json!({ "rootId": mine, "name": "My files", "private": true }),
        )
        .await;
    assert_eq!(made.status, StatusCode::CREATED, "{}", made.text());
    let owner = app.token_for(mine, ALL);
    let pitch = id(&app.folder(&owner, mine, "Pitch").await["id"]);
    let notes = id(&app
        .upload(&owner, pitch, "Notes.md", Some("text/markdown"), b"Hello")
        .await["node"]["id"]);
    let secret = id(&app
        .upload(&owner, mine, "Secret.md", Some("text/markdown"), b"Hidden")
        .await["node"]["id"]);
    let shared = |user: &str, name: &str, actions: &[&str]| {
        let mut spec = app.spec();
        spec.user_id = user.into();
        spec.name = name.into();
        spec.roots = Default::default();
        spec.items =
            Some(json!([{ "node": pitch, "root": mine, "actions": actions, "as": "Pitch" }]));
        app.signer.mint(&spec).unwrap()
    };

    let mut viewer = Client::connect(
        addr,
        &shared("u_dana", "Dana Brooks", READ),
        "tab-dana-1",
        view(None),
    )
    .await;
    let room = viewer.join(notes, "page").await;
    assert_eq!(room["readOnly"], true);

    let mut editor = Client::connect(
        addr,
        &shared("u_casey", "Casey Foster", ALL),
        "tab-casey-1",
        view(None),
    )
    .await;
    let room = editor.join(notes, "page").await;
    assert_eq!(room["readOnly"], false);

    // The rest of the root isn't there for them.
    viewer
        .send(json!({ "t": "join", "node": secret, "kind": "page", "body": "whole" }))
        .await;
    assert_eq!(viewer.error().await["code"], "not_found");

    // The owner moves the file out of Pitch, still in the same root: both leave the room at once,
    // with the tokens they already hold.
    let moved = app.move_node(&owner, notes, mine, None).await;
    assert_eq!(moved.status, StatusCode::OK, "{}", moved.text());
    assert_eq!(viewer.json_for("left", notes).await["reason"], "forbidden");
    assert_eq!(editor.json_for("left", notes).await["reason"], "forbidden");
}

#[tokio::test]
async fn a_folder_moved_out_of_a_shared_item_takes_its_files_rooms_with_it() {
    let (app, addr) = start(fast()).await;
    let mine = uuid::Builder::from_custom_bytes(*Uuid::new_v4().as_bytes()).into_uuid();
    let made = app
        .internal(
            Method::POST,
            &format!("/internal/v1/workspaces/{}/roots", app.workspace_id),
            json!({ "rootId": mine, "name": "My files", "private": true }),
        )
        .await;
    assert_eq!(made.status, StatusCode::CREATED, "{}", made.text());
    let owner = app.token_for(mine, ALL);
    let pitch = id(&app.folder(&owner, mine, "Pitch").await["id"]);
    let drafts = id(&app.folder(&owner, pitch, "Drafts").await["id"]);
    let deck = id(&app
        .upload(&owner, drafts, "Deck.md", Some("text/markdown"), b"Deck")
        .await["node"]["id"]);
    let mut spec = app.spec();
    spec.user_id = "u_dana".into();
    spec.name = "Dana Brooks".into();
    spec.roots = Default::default();
    spec.items = Some(json!([{ "node": pitch, "root": mine, "actions": ALL, "as": "Pitch" }]));
    let token = app.signer.mint(&spec).unwrap();
    let mut dana = Client::connect(addr, &token, "tab-dana-1", view(None)).await;
    assert_eq!(dana.join(deck, "page").await["readOnly"], false);

    // Drafts leaves Pitch for elsewhere in the same root: the file's own room hears no event of its
    // own, and still Dana leaves it.
    let moved = app.move_node(&owner, drafts, mine, None).await;
    assert_eq!(moved.status, StatusCode::OK, "{}", moved.text());
    assert_eq!(dana.json_for("left", deck).await["reason"], "forbidden");
}
