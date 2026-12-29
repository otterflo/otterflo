//! The person's own connectors in a run on their computer: the MCP servers of their own Claude Code,
//! Codex or Antigravity (contracts/agent-runs.md, "A person's Mac").
//!
//! With no rule set for one of their tools, a tool that only reads runs with no card in a chat only
//! the person reads. In a chat or a task others read, the first read of a connector asks, and Always
//! allow on that card covers everything that only reads there, in that conversation. Every other
//! tool asks: one that sends, changes, deletes or spends, and one whose name doesn't say.
//!
//! The agents' adapters don't pass on what a server says of its tools (`readOnlyHint`), so a tool
//! only reads when its name says so (`only_reads`), and a name that could mean more asks.
//!
//! What such a read brought in is the person's own, so before the run writes where others read, one
//! card asks (`save_shared`), as a sandbox's run that used its person's own account does
//! (sharing/lib/shared-writes.ts in the API).

use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::Mutex;

use serde_json::Value;

/// The rule key of the card before a run shows others what it read from the person's own connector.
pub const SAVE_SHARED: &str = "save_shared";

/// What a reading tool's name starts with, after its server's own name (`slack_search_users`).
/// Not `crawl`: it starts a job over a whole site, which its service may charge for.
const READS: [&str; 20] = [
    "browse", "compare", "count", "describe", "estimate", "explore", "fetch", "find", "get", "inspect", "list", "lookup", "read", "research",
    "retrieve", "scrape", "search", "summarize", "view", "whoami",
];

/// Words that mean a tool may do more than read, or reads a secret, anywhere in its name
/// (`get_or_create_label`, `find_and_replace`, `get_access_token`).
const MORE_THAN_READS: [&str; 70] = [
    "add", "and", "apply", "approve", "archive", "assign", "buy", "cancel", "charge", "clear", "connect", "create", "credential", "credentials", "delete",
    "deploy", "destroy", "disable", "download", "drop", "edit", "enable", "erase", "exec", "execute", "export", "forward", "generate", "grant", "import",
    "insert", "install", "invite", "invoke", "kill", "make", "mark", "merge", "modify", "move", "or", "password", "passwords", "pay", "publish",
    "purchase", "purge", "refund", "register", "remove", "rename", "replace", "reply", "reset", "revoke", "save", "secret", "secrets", "send", "set",
    "share", "sql", "submit", "then", "token", "tokens", "transfer", "trash", "update", "write",
];

/// The words of a tool's or a server's name, lower case: `getUserById` and `get-user_by.id` alike.
fn words(name: &str) -> Vec<String> {
    let mut words: Vec<String> = Vec::new();
    let mut word = String::new();
    let mut after_lower = false;
    for c in name.chars() {
        if (!c.is_alphanumeric() || (c.is_uppercase() && after_lower)) && !word.is_empty() {
            words.push(std::mem::take(&mut word));
        }
        if c.is_alphanumeric() {
            word.extend(c.to_lowercase());
        }
        after_lower = c.is_lowercase() || c.is_ascii_digit();
    }
    if !word.is_empty() {
        words.push(word);
    }
    words
}

/// Whether a connector's tool only reads, as far as its name says: it starts with a reading word
/// (its server's own name aside), and no word in it could mean more. A call that names an HTTP
/// method other than GET or HEAD does more, whatever its name.
pub fn only_reads(server: &str, tool: &str, call: &Value) -> bool {
    let of_server = words(server);
    let mut name = words(tool);
    while name.len() > 1 && of_server.contains(&name[0]) {
        name.remove(0);
    }
    if name.concat() == "whoami" {
        name = vec!["whoami".to_string()];
    }
    let reads = name.first().is_some_and(|first| READS.contains(&first.as_str()));
    let more = name.iter().any(|word| MORE_THAN_READS.contains(&word.as_str()));
    let key = name.windows(2).any(|pair| pair[0] == "api" && matches!(pair[1].as_str(), "key" | "keys"));
    let method = arguments(call).get("method").and_then(Value::as_str).is_some_and(|method| !matches!(method.to_ascii_uppercase().as_str(), "GET" | "HEAD"));
    reads && !more && !key && !method
}

/// An MCP call's own arguments: Claude Code's are the input itself, Codex's and Antigravity's are nested.
fn arguments(call: &Value) -> &Value {
    let input = call.get("rawInput").unwrap_or(&Value::Null);
    ["arguments", "Arguments"].iter().find_map(|key| input.get(*key).filter(|value| value.is_object())).unwrap_or(input)
}

/// What the app keeps of each conversation's connectors while it runs (never on disk): the ones the
/// person let it read from where others read, and the ones a run read with no card.
#[derive(Debug, Default)]
pub struct Connectors(Mutex<HashMap<String, Conversation>>);

#[derive(Debug, Default)]
struct Conversation {
    allowed: HashSet<String>,
    read: BTreeSet<String>,
}

impl Connectors {
    /// The person's Always allow on a connector's reads, in this conversation.
    pub fn allow(&self, conversation: &str, server: &str) {
        self.0.lock().unwrap().entry(conversation.to_string()).or_default().allowed.insert(server.to_string());
    }

    pub fn allowed(&self, conversation: &str, server: &str) -> bool {
        self.0.lock().unwrap().get(conversation).is_some_and(|kept| kept.allowed.contains(server))
    }

    /// A run read from a connector with no card. A later run of the conversation still has what it
    /// brought in, in its messages.
    pub fn read(&self, conversation: &str, server: &str) {
        self.0.lock().unwrap().entry(conversation.to_string()).or_default().read.insert(server.to_string());
    }

    /// The connectors the conversation's runs read with no card.
    pub fn read_in(&self, conversation: &str) -> BTreeSet<String> {
        self.0.lock().unwrap().get(conversation).map(|kept| kept.read.clone()).unwrap_or_default()
    }
}

/// Otterflo's tools that write where others may read, as the API lists them (`sharedWriteOf`,
/// sharing/lib/shared-writes.ts).
const SHOWS: [&str; 33] = [
    "add_comment", "comment_on_pull_request", "convert_document", "create_routine", "create_task", "design_add_asset", "design_bind_data", "design_create",
    "design_create_artboard", "design_delete_nodes", "design_duplicate_nodes", "design_move_nodes", "design_rename_nodes", "design_set_text",
    "design_unbind", "design_update_styles", "design_write_html", "generate_image", "message_helper", "open_pull_request", "post_message", "reply_comment",
    "reply_to_review_comment", "resolve_review_thread", "restore_version", "save_skill", "start_helpers", "update_instructions", "update_pull_request",
    "update_pull_request_branch", "update_routine", "update_task", "write_file",
];

/// The arguments that say where one of them writes.
const WHERE: [&str; 4] = ["outputPath", "path", "saveTo", "designId"];

/// The names of a person's own folder at the top of a workspace (Private, once My files).
const OWN_FOLDERS: [&str; 2] = ["Private", "My files"];

/// Whether a workspace path is in the person's own folder, which nobody else reads.
pub fn own_path(path: &str) -> bool {
    let mut parts = path.split('/').filter(|part| !part.is_empty());
    !path.contains("..") && parts.next().is_some_and(|top| OWN_FOLDERS.iter().any(|own| own.eq_ignore_ascii_case(top)))
}

/// Whether a call of Otterflo's own tool `tool` writes where others can read, in a chat only the
/// person reads. One that says nowhere counts as where others read.
pub fn shows_others(tool: &str, call: &Value) -> bool {
    if !SHOWS.contains(&tool) {
        return false;
    }
    let input = arguments(call);
    let text = |key: &str| input.get(key).and_then(Value::as_str).map(str::trim).filter(|value| !value.is_empty());
    match tool {
        // Its post is in the chat, which only the person reads.
        "post_message" => false,
        "update_instructions" | "save_skill" => text("scope") != Some("personal"),
        // A status, an assignee or a date carries nothing.
        "update_task" => ["title", "description", "comment", "labels"].iter().any(|key| input.get(*key).is_some_and(|value| !value.is_null())),
        _ => {
            let named: Vec<&str> = WHERE.iter().filter_map(|key| text(key)).collect();
            // An image with no place of its own is the chat's.
            if named.is_empty() { tool != "generate_image" } else { !named.into_iter().all(own_path) }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn reads(server: &str, tool: &str) -> bool {
        only_reads(server, tool, &Value::Null)
    }

    #[test]
    fn a_name_that_only_reads_is_a_read() {
        for (server, tool) in [
            ("claude_ai_OpenSEO", "whoami"),
            ("claude_ai_OpenSEO", "get_domain_overview"),
            ("claude_ai_OpenSEO", "get_google_analytics_key_events"),
            ("claude_ai_OpenSEO", "list_projects"),
            ("claude_ai_OpenSEO", "research_keywords"),
            ("claude_ai_OpenSEO", "scrape_page"),
            ("notion", "notion-search"),
            ("claude_ai_Slack", "slack_read_channel"),
            ("github", "getPullRequest"),
            ("composio", "COMPOSIO_SEARCH_TOOLS"),
            ("me", "whoAmI"),
        ] {
            assert!(reads(server, tool), "{server} {tool}");
        }
    }

    #[test]
    fn a_name_that_could_do_more_or_does_not_say_asks() {
        for (server, tool) in [
            ("gmail", "send_message"),
            ("gmail", "trash_thread"),
            ("gmail", "mark_as_read"),
            ("claude_ai_OpenSEO", "run_site_audit"),
            ("claude_ai_OpenSEO", "crawl_website"),
            ("claude_ai_OpenSEO", "save_keywords"),
            ("labels", "get_or_create_label"),
            ("editor", "find_and_replace"),
            ("editor", "searchAndReplace"),
            ("stripe", "create_refund"),
            ("shop", "check_out"),
            ("db", "query"),
            ("db", "execute_sql"),
            ("db", "read_sql"),
            ("vault", "get_secret"),
            ("vault", "get_api_key"),
            ("vault", "list_access_tokens"),
            ("claude_ai_Revana", "buy_credits"),
            ("composio", "COMPOSIO_MULTI_EXECUTE_TOOL"),
            // Another product's name first: it doesn't start by reading.
            ("composio", "LINEAR_GET_ISSUE"),
            ("mail", "getaway"),
            ("codex", "tool"),
            // A server's name alone is no reading word.
            ("search", "delete_index"),
            ("get", "get"),
        ] {
            let expected = tool == "get";
            assert_eq!(reads(server, tool), expected, "{server} {tool}");
        }
        // A fetch that posts.
        assert!(only_reads("web", "fetch", &json!({ "rawInput": { "url": "https://acme.example", "method": "get" } })));
        assert!(!only_reads("web", "fetch", &json!({ "rawInput": { "url": "https://acme.example", "method": "POST" } })));
        assert!(!only_reads("web", "fetch", &json!({ "rawInput": { "server": "web", "tool": "fetch", "arguments": { "method": "PUT" } } })));
    }

    #[test]
    fn no_reading_word_is_also_a_word_that_does_more() {
        assert!(READS.iter().all(|word| !MORE_THAN_READS.contains(word)));
    }

    #[test]
    fn remembers_each_conversation_apart() {
        let connectors = Connectors::default();
        connectors.allow("u.w/c1", "openseo");
        connectors.read("u.w/c2", "gmail");
        assert!(connectors.allowed("u.w/c1", "openseo"));
        assert!(!connectors.allowed("u.w/c1", "gmail"));
        assert!(!connectors.allowed("u.w/c2", "openseo"));
        assert_eq!(connectors.read_in("u.w/c2").into_iter().collect::<Vec<_>>(), ["gmail"]);
        assert!(connectors.read_in("u.w/c1").is_empty());
    }

    #[test]
    fn says_which_writes_others_read() {
        let call = |input: Value| json!({ "rawInput": input });
        assert!(shows_others("write_file", &call(json!({ "path": "/Marketing/seo.md" }))));
        assert!(!shows_others("write_file", &call(json!({ "path": "/Private/seo.md" }))));
        assert!(!shows_others("write_file", &call(json!({ "path": "/my files/seo.md" }))));
        assert!(shows_others("write_file", &call(json!({ "path": "/Private/../Marketing/seo.md" }))));
        // It is written beside its source, or where it says.
        assert!(shows_others("convert_document", &call(json!({ "path": "/Private/a.md", "outputPath": "/Sales/a.pdf" }))));
        assert!(shows_others("write_file", &call(json!({}))));
        assert!(shows_others("create_task", &call(json!({ "title": "Fix the titles" }))));
        assert!(shows_others("update_task", &call(json!({ "id": "DEV-1", "comment": "Done" }))));
        assert!(!shows_others("update_task", &call(json!({ "id": "DEV-1", "status": "done" }))));
        assert!(!shows_others("post_message", &call(json!({ "text": "Hi" }))));
        assert!(!shows_others("save_skill", &call(json!({ "scope": "personal" }))));
        assert!(!shows_others("read_file", &call(json!({ "path": "/Marketing/seo.md" }))));
        // Codex nests a call's arguments.
        assert!(!shows_others("write_file", &call(json!({ "server": "otterflo", "tool": "write_file", "arguments": { "path": "/Private/seo.md" } }))));
    }

    /// Every tool of Otterflo's that changes something is known here: as one that writes where
    /// others may read, or as one that doesn't. A new one fails this until it is placed.
    #[test]
    fn knows_every_otterflo_tool_that_changes_something() {
        const SHOWS_NOBODY: [&str; 13] = [
            // Questions to the person, and their own memories.
            "ask_person", "close_card", "remember",
            // They carry no words of the run's.
            "delete_skill", "merge_pull_request", "resolve_comment", "stop_helper", "watch_pull_request", "delete_chat", "use_secret",
            // Its own rules, and cards, are the account's.
            "run_plugin_api", "change_plugin_rules", "ask_to_merge",
        ];
        let file: Value = serde_json::from_str(include_str!("../../../../../packages/agent-registry/tools.json")).unwrap();
        for (name, tool) in file["tools"].as_object().unwrap() {
            if tool["source"] == "otterflo" && tool["readOnly"] == false {
                assert!(SHOWS.contains(&name.as_str()) || SHOWS_NOBODY.contains(&name.as_str()), "{name}: does it write where others read?");
            }
        }
    }
}
