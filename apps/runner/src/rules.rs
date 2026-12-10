//! Tool rules (Allowed / Ask / Off by tool name), as contracts/agent-runs.md has them under
//! "Rule keys", and what each harness makes of them.
//!
//! Rule keys a harness understands:
//! - `*`: the default for every tool. Without it, a tool follows the API's default for it.
//! - Sandbox tools: `shell`, `edit` (also covers write and patch), `read`, `glob`, `grep`,
//!   `skill` and `webfetch`. `glob`, `grep` and `skill` follow `read` unless set. `bash`,
//!   `write` and `patch` are other names for `shell` and `edit`. Agents' own `websearch` and
//!   `external_directory` are sandbox tools too, with no default of the API's: they ask.
//! - Pushes through the git proxy: `git_push`, and `git_force_push` for a push that rewrites the
//!   branch, which follows the stricter of the two.
//! - MCP tools: the tool's name (`write_file`, on every MCP server), or `<server>:<tool>`.
//!   `<server>:*` covers a whole server.
//!
//! The defaults, which keys are the sandbox's, their other names and which only read are the
//! API's tool catalog, as `packages/agent-registry/tools.json` has them (written by the API's
//! tests, read here as the runner builds; the Mac app reads the same file). A tool with no rule
//! of its own and no `*` follows the API's default for it, never one of the runner's own; a tool
//! the catalog doesn't list asks. The API writes every sandbox tool's rule into a run's rules
//! anyway, so the defaults only decide for a tool it left out: an agent's own tool, or a run from
//! an API that doesn't write them.
//!
//! A run that plans first (contracts/agent-runs.md, "Plan first") has every change tool Off until
//! its plan is approved, when the `rules` control brings the rules it works by from then on: its
//! permission requests and pushes read them live (`LiveRules`).

use serde::de::{Deserializer, MapAccess, Visitor};
use serde::{Deserialize, Serialize, Serializer};
use std::collections::{BTreeMap, HashMap};
use std::fmt;
use std::sync::{Arc, LazyLock};
use std::time::Duration;
use tokio::sync::watch;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Rule {
    Allowed,
    Ask,
    Off,
}

impl Rule {
    fn parse(value: &str) -> Option<Rule> {
        match value {
            "allowed" => Some(Rule::Allowed),
            "ask" => Some(Rule::Ask),
            "off" => Some(Rule::Off),
            _ => None,
        }
    }
}

/// Rules by tool name, in the order the API sent them. Values that are not rules are left out.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Rules(Vec<(String, Rule)>);

impl Rules {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn get(&self, key: &str) -> Option<Rule> {
        self.0.iter().find(|(k, _)| k == key).map(|(_, rule)| *rule)
    }

    /// Sets a rule, keeping the place of one already there.
    pub fn set(&mut self, key: impl Into<String>, rule: Rule) {
        let key = key.into();
        match self.0.iter_mut().find(|(k, _)| *k == key) {
            Some(entry) => entry.1 = rule,
            None => self.0.push((key, rule)),
        }
    }

    pub fn iter(&self) -> impl Iterator<Item = (&str, Rule)> {
        self.0.iter().map(|(key, rule)| (key.as_str(), *rule))
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl<K: Into<String>> FromIterator<(K, Rule)> for Rules {
    fn from_iter<I: IntoIterator<Item = (K, Rule)>>(iter: I) -> Self {
        let mut rules = Rules::new();
        for (key, rule) in iter {
            rules.set(key, rule);
        }
        rules
    }
}

impl<'de> Deserialize<'de> for Rules {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct RulesVisitor;
        impl<'de> Visitor<'de> for RulesVisitor {
            type Value = Rules;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("rules by tool name")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Rules, A::Error> {
                let mut rules = Rules::new();
                while let Some((key, value)) = map.next_entry::<String, serde_json::Value>()? {
                    if let Some(rule) = value.as_str().and_then(Rule::parse) {
                        rules.set(key, rule);
                    }
                }
                Ok(rules)
            }
            fn visit_unit<E>(self) -> Result<Rules, E> {
                Ok(Rules::new())
            }
        }
        deserializer.deserialize_any(RulesVisitor)
    }
}

impl Serialize for Rules {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeMap;
        let mut map = serializer.serialize_map(Some(self.0.len()))?;
        for (key, rule) in &self.0 {
            map.serialize_entry(key, rule)?;
        }
        map.end()
    }
}

/// Where the harness writes the run's agent config. Root-owned in the sandbox images.
pub const CONFIG_DIR: &str = "/etc/otterflo";

/// OpenCode's permission actions for the sandbox's own tools, each a sandbox rule key of the
/// API's catalog (a test checks them against tools.json).
pub const SANDBOX_TOOLS: [&str; 7] = ["shell", "edit", "read", "glob", "grep", "skill", "webfetch"];
/// OpenCode tool names that use another tool's permission action.
const TOOL_ACTIONS: [(&str, &str); 2] = [("write", "edit"), ("patch", "edit")];

/// The API's tool catalog as the runner reads it (`packages/agent-registry/tools.json`).
const TOOLS_JSON: &str = include_str!("../../../packages/agent-registry/tools.json");

/// tools.json: every catalog tool a run can be offered, the names agents give their own tools, and
/// a saved file's media type by its extension.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    tools: BTreeMap<String, CatalogTool>,
    sandbox: SandboxNames,
    media_types: MediaTypes,
}

/// Media types by extension (lower case): text files' first, then binary ones.
#[derive(Deserialize)]
struct MediaTypes {
    text: HashMap<String, String>,
    binary: HashMap<String, String>,
}

/// A catalog tool, by its rule key.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CatalogTool {
    /// `otterflo` (the Otterflo MCP server's) or `sandbox` (an agent's own, in its sandbox).
    source: String,
    read_only: bool,
    /// What it follows with no rule of its own and no `*`, on a sandbox (the runner's places).
    default: Rule,
    /// The key whose rule it takes first: `read`, for `glob`, `grep` and `skill`.
    follows: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SandboxNames {
    /// Built-in tool names across agents (`exec_command`), lower case, and the sandbox tool each is.
    tool_names: HashMap<String, String>,
    /// ACP tool call kinds (`execute`), and the sandbox tool each is.
    kinds: HashMap<String, String>,
    /// Other names for sandbox rule keys, in the order they are looked up.
    rule_aliases: Vec<(String, String)>,
    /// Rule keys of agents' own sandbox tools that the catalog lists no default for.
    agent_rule_keys: Vec<String>,
    /// Arguments of agents' own tools that name a file or folder.
    path_args: Vec<String>,
}

static CATALOG: LazyLock<Catalog> =
    LazyLock::new(|| serde_json::from_str(TOOLS_JSON).expect("packages/agent-registry/tools.json"));

/// The API's tool catalog (tools.json).
pub fn catalog() -> &'static Catalog {
    &CATALOG
}

impl Catalog {
    fn tool(&self, source: &str, key: &str) -> Option<&CatalogTool> {
        self.tools.get(key).filter(|tool| tool.source == source)
    }

    /// The Otterflo MCP tools that only read (`readOnlyHint`), by name.
    pub fn otterflo_read_only(&self) -> impl Iterator<Item = &str> {
        self.tools
            .iter()
            .filter(|(_, tool)| tool.source == OTTERFLO_SERVER && tool.read_only)
            .map(|(key, _)| key.as_str())
    }

    /// The key a sandbox tool's rule key takes its rule from first (`read` for `grep`).
    fn follows(&self, key: &str) -> Option<&str> {
        self.tool(SANDBOX_SERVER, key)?.follows.as_deref()
    }

    /// Other names for a sandbox rule key (`bash` for `shell`), in the order they are looked up.
    fn aliases_of<'a>(&'a self, key: &'a str) -> impl Iterator<Item = &'a str> {
        self.sandbox
            .rule_aliases
            .iter()
            .filter(move |(_, target)| target == key)
            .map(|(alias, _)| alias.as_str())
    }

    /// The rule key another name stands for (`shell` for `bash`), or the key itself.
    fn rule_key_of<'a>(&'a self, key: &'a str) -> &'a str {
        self.sandbox
            .rule_aliases
            .iter()
            .find(|(alias, _)| alias == key)
            .map_or(key, |(_, target)| target.as_str())
    }

    /// Whether a rule key (or another name for one) is a sandbox tool's: the catalog's sandbox
    /// tools, and agents' own that it lists no default for.
    fn is_sandbox_key(&self, key: &str) -> bool {
        self.tool(SANDBOX_SERVER, key).is_some()
            || self
                .sandbox
                .rule_aliases
                .iter()
                .any(|(alias, _)| alias == key)
            || self
                .sandbox
                .agent_rule_keys
                .iter()
                .any(|known| known == key)
    }

    /// The sandbox tool an agent's built-in tool name is (`exec_command` is `shell`). The names are
    /// lower case: a caller that reads names in any case lowers them first.
    pub fn sandbox_tool_named(&self, name: &str) -> Option<&str> {
        self.sandbox.tool_names.get(name).map(String::as_str)
    }

    /// The sandbox tool an ACP tool call's kind stands for (`execute` is `shell`).
    pub fn sandbox_tool_of_kind(&self, kind: &str) -> Option<&str> {
        self.sandbox.kinds.get(kind).map(String::as_str)
    }

    /// Whether an argument of an agent's own tool names a file or folder (`file_path`, `cwd`).
    pub fn is_path_arg(&self, name: &str) -> bool {
        self.sandbox.path_args.iter().any(|arg| arg == name)
    }

    /// The media type the API gives a file of this name, by its extension (`notes.MD` is
    /// `text/markdown; charset=utf-8`), or None for an extension it doesn't know.
    pub fn media_type(&self, name: &str) -> Option<&str> {
        let (_, extension) = name.rsplit_once('.')?;
        let extension = extension.to_lowercase();
        self.media_types
            .text
            .get(&extension)
            .or_else(|| self.media_types.binary.get(&extension))
            .map(String::as_str)
    }

    /// The rule a tool follows with no rule of its own and no `*`: the API's default for it (on a
    /// sandbox), or Ask for a tool the catalog doesn't list.
    fn default_rule(&self, tool: &ToolRef) -> Rule {
        let known = match tool.server.as_str() {
            SANDBOX_SERVER => self.tool(SANDBOX_SERVER, &tool.rule_key),
            OTTERFLO_SERVER => self.tool(OTTERFLO_SERVER, &tool.name),
            _ => None,
        };
        known.map_or(Rule::Ask, |tool| tool.default)
    }
}

/// The server of a coding agent's own tools, which work in its sandbox.
const SANDBOX_SERVER: &str = "sandbox";

/// The MCP server's name for the run's tools, in step events (`tool.server`).
pub const OTTERFLO_SERVER: &str = "otterflo";

/// One tool, as rules and step events see it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ToolRef {
    /// The rule key: what `always_allow` saves a rule for.
    pub rule_key: String,
    /// The tool and where it comes from (`sandbox`, an MCP server, `opencode` or `agent`).
    pub name: String,
    pub server: String,
}

impl ToolRef {
    pub fn new(
        rule_key: impl Into<String>,
        name: impl Into<String>,
        server: impl Into<String>,
    ) -> Self {
        Self {
            rule_key: rule_key.into(),
            name: name.into(),
            server: server.into(),
        }
    }

    pub fn sandbox(name: &str, rule_key: &str) -> Self {
        Self::new(rule_key, name, SANDBOX_SERVER)
    }
}

/// The rule key for a push that rewrites the conversation's branch (not a fast-forward). It asks
/// when no rule is set, and a rewrite follows the stricter of it and `git_push` (`forced_push_rule`).
pub const GIT_FORCE_PUSH: &str = "git_force_push";

/// The rule for one tool: its own key (or another name for it), then the key it follows (`read`
/// for glob, grep and skill), then `*`, then the API's default for it (tools.json). MCP tools look
/// up `<server>:<tool>`, `<server>:*` and the bare name. A tool the catalog doesn't list, with no
/// rule at all, asks.
pub fn rule_for(tool: &ToolRef, rules: &Rules) -> Rule {
    let catalog = catalog();
    let fallback = || rules.get("*").unwrap_or_else(|| catalog.default_rule(tool));
    match tool.server.as_str() {
        SANDBOX_SERVER => {
            let key = tool.rule_key.as_str();
            let own = rules
                .get(key)
                .or_else(|| catalog.aliases_of(key).find_map(|alias| rules.get(alias)));
            let family = catalog
                .follows(key)
                .and_then(|followed| rules.get(followed));
            own.or(family).unwrap_or_else(fallback)
        }
        "opencode" | "agent" => rules.get(&tool.name).unwrap_or_else(fallback),
        server => rules
            .get(&format!("{server}:{}", tool.name))
            .or_else(|| rules.get(&format!("{server}:*")))
            .or_else(|| rules.get(&tool.name))
            .unwrap_or_else(fallback),
    }
}

/// The stricter of two rules: Off, then Ask, then Allowed.
pub fn stricter(a: Rule, b: Rule) -> Rule {
    match (a, b) {
        (Rule::Off, _) | (_, Rule::Off) => Rule::Off,
        (Rule::Ask, _) | (_, Rule::Ask) => Rule::Ask,
        _ => Rule::Allowed,
    }
}

/// The rule for a push that rewrites the branch: the stricter of `git_push` and `git_force_push`.
/// With neither set, `git_push` runs and `git_force_push` asks, so a rewrite asks.
pub fn forced_push_rule(rules: &Rules) -> Rule {
    stricter(
        rule_for(&ToolRef::sandbox("git_push", "git_push"), rules),
        rule_for(&ToolRef::sandbox(GIT_FORCE_PUSH, GIT_FORCE_PUSH), rules),
    )
}

/// Whether a rule key names a sandbox tool (or another name for one), rather than an MCP tool:
/// the catalog's sandbox tools (pushes through the git proxy among them), and agents' own.
pub fn is_sandbox_rule_key(key: &str) -> bool {
    catalog().is_sandbox_key(&key.to_lowercase())
}

/// OpenCode's name for a server or tool: anything but letters, digits, `_` and `-` becomes `_`.
pub fn normalize_name(name: &str) -> String {
    name.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

/// MCP server names as the agent sees them, in order: kept unique and off OpenCode's own
/// `opencode_` and `browser` tools.
pub fn mcp_server_names<'a>(servers: impl IntoIterator<Item = &'a str>) -> Vec<(String, String)> {
    let mut names: Vec<(String, String)> = Vec::new();
    let mut used: Vec<String> = Vec::new();
    for original in servers {
        let mut base = normalize_name(original);
        if base.is_empty() {
            base = "mcp".into();
        }
        let lower = base.to_lowercase();
        if lower == "opencode" || lower == "browser" {
            base = format!("{base}-mcp");
        }
        let mut name = base.clone();
        let mut i = 2;
        while used.contains(&name.to_lowercase()) {
            name = format!("{base}-{i}");
            i += 1;
        }
        used.push(name.to_lowercase());
        match names.iter_mut().find(|(o, _)| o == original) {
            Some(entry) => entry.1 = name,
            None => names.push((original.to_string(), name)),
        }
    }
    names
}

/// Which tool an OpenCode tool name or permission action is.
pub fn tool_ref<'a>(name: &str, servers: impl IntoIterator<Item = &'a str>) -> ToolRef {
    let lower = name.to_lowercase();
    let action = TOOL_ACTIONS
        .iter()
        .find(|(tool, _)| *tool == lower)
        .map(|(_, action)| *action);
    if SANDBOX_TOOLS.contains(&lower.as_str()) || action.is_some() || lower == "websearch" {
        return ToolRef::sandbox(&lower, action.unwrap_or(&lower));
    }
    if lower == "external_directory" {
        return ToolRef::sandbox("external_directory", "external_directory");
    }
    for (original, normalized) in mcp_server_names(servers) {
        let prefix = format!("{normalized}_");
        if name.len() > prefix.len() && name.starts_with(&prefix) {
            let tool = &name[prefix.len()..];
            return ToolRef::new(tool, tool, original);
        }
    }
    ToolRef::new(name, name, "opencode")
}

/// `*` and `?` wildcards, as OpenCode matches permission actions.
pub fn wildcard(value: &str, pattern: &str) -> bool {
    let value: Vec<char> = value.chars().collect();
    let pattern: Vec<char> = pattern.chars().collect();
    let (mut v, mut p) = (0, 0);
    let (mut star, mut mark) = (None::<usize>, 0);
    while v < value.len() {
        if p < pattern.len() && (pattern[p] == '?' || pattern[p] == value[v]) {
            v += 1;
            p += 1;
        } else if p < pattern.len() && pattern[p] == '*' {
            star = Some(p);
            mark = v;
            p += 1;
        } else if let Some(s) = star {
            p = s + 1;
            mark += 1;
            v = mark;
        } else {
            return false;
        }
    }
    while p < pattern.len() && pattern[p] == '*' {
        p += 1;
    }
    p == pattern.len()
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct PermissionRule {
    pub action: String,
    pub resource: String,
    pub effect: &'static str,
}

impl PermissionRule {
    fn new(action: impl Into<String>, resource: impl Into<String>, effect: &'static str) -> Self {
        Self {
            action: action.into(),
            resource: resource.into(),
            effect,
        }
    }
}

/// A hard allow or deny for every agent in the sandbox, including any OpenCode starts on its own.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Policy {
    pub action: String,
    pub resource: String,
    pub effect: &'static str,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct PermissionPlan {
    /// Ordered rules for the session: the last match wins.
    pub permissions: Vec<PermissionRule>,
    pub policies: Vec<Policy>,
}

fn effect_of(rule: Rule) -> &'static str {
    match rule {
        Rule::Allowed => "allow",
        Rule::Off => "deny",
        Rule::Ask => "ask",
    }
}

/// OpenCode's own tools that make no sense in a run: they never reach the model.
pub fn fixed_rules() -> Vec<PermissionRule> {
    vec![
        // The sandbox is the boundary, so paths outside the workdir need no extra check.
        PermissionRule::new("external_directory", "*", "allow"),
        // No Code Mode: each tool is called on its own, with its own step and approval.
        PermissionRule::new("execute", "*", "deny"),
        // The browser tools drive the OpenCode desktop app's browser.
        PermissionRule::new("browser", "*", "deny"),
        // Session, worktree, model and MCP resource utilities.
        PermissionRule::new("opencode_*", "*", "deny"),
        // Nobody is there to answer a question; the agent says what it needs in its reply.
        PermissionRule::new("question", "*", "deny"),
        // Subagent sessions follow their own agent's permissions, not the run's rules.
        PermissionRule::new("subagent", "*", "deny"),
        PermissionRule::new("todowrite", "*", "deny"),
    ]
}

/// The effect OpenCode uses for `action` on every resource: the last rule that matches.
fn effective(rules: &[PermissionRule], action: &str) -> &'static str {
    rules
        .iter()
        .rev()
        .find(|rule| rule.resource == "*" && wildcard(action, &rule.action))
        .map(|rule| rule.effect)
        .unwrap_or("ask")
}

/// Turns a run's rules into OpenCode permissions, and the policies that mirror their denies.
pub fn plan_permissions<'a>(
    rules: &Rules,
    servers: impl IntoIterator<Item = &'a str>,
) -> PermissionPlan {
    let names = mcp_server_names(servers);
    let mut ordered = vec![PermissionRule::new(
        "*",
        "*",
        effect_of(rules.get("*").unwrap_or(Rule::Ask)),
    )];

    // Every sandbox tool, by its resolved rule.
    for tool in SANDBOX_TOOLS {
        ordered.push(PermissionRule::new(
            tool,
            "*",
            effect_of(rule_for(&ToolRef::sandbox(tool, tool), rules)),
        ));
    }

    // MCP tools with a rule of their own, and the Otterflo tools that only read. A server-wide
    // rule comes first, so the rules for single tools after it win.
    for (original, normalized) in &names {
        if let Some(wide) = rules.get(&format!("{original}:*")) {
            ordered.push(PermissionRule::new(
                format!("{normalized}_*"),
                "*",
                effect_of(wide),
            ));
        }
        let mut tools: Vec<String> = Vec::new();
        let mut add = |tool: &str| {
            if !tools.iter().any(|t| t == tool) {
                tools.push(tool.to_string());
            }
        };
        if original == OTTERFLO_SERVER {
            catalog().otterflo_read_only().for_each(&mut add);
        }
        for (key, _) in rules.iter() {
            match key.find(':') {
                Some(colon) if colon > 0 => {
                    if key[..colon].eq_ignore_ascii_case(original) && &key[colon + 1..] != "*" {
                        add(&key[colon + 1..]);
                    }
                }
                _ if key != "*" && !is_sandbox_rule_key(key) => add(key),
                _ => {}
            }
        }
        for tool in tools {
            let rule = rule_for(&ToolRef::new(&tool, &tool, original.as_str()), rules);
            ordered.push(PermissionRule::new(
                format!("{normalized}_{}", normalize_name(&tool)),
                "*",
                effect_of(rule),
            ));
        }
    }

    ordered.extend(fixed_rules());
    // Keep the run's config out of the agent's file tools, unless the tool is off anyway.
    for action in ["read", "edit"] {
        if effective(&ordered, action) != "deny" {
            ordered.push(PermissionRule::new(
                action,
                format!("{CONFIG_DIR}/*"),
                "deny",
            ));
        }
    }

    // Policies in the same order. A policy `allow` only lifts an earlier deny; it grants nothing.
    let mut policies = Vec::new();
    let mut denied = false;
    for rule in &ordered {
        let resource = if rule.action == "*" && rule.resource == "*" {
            "*".to_string()
        } else {
            format!("{}:{}", rule.action, rule.resource)
        };
        if rule.effect == "deny" {
            policies.push(Policy {
                action: "tool.use".into(),
                resource,
                effect: "deny",
            });
            denied = true;
        } else if denied {
            policies.push(Policy {
                action: "tool.use".into(),
                resource,
                effect: "allow",
            });
        }
    }
    PermissionPlan {
        permissions: ordered,
        policies,
    }
}

/// The rules a coding harness applies itself. The sandbox's own tools and `*` keep their rules.
/// The Otterflo MCP tools are enforced by the API's MCP server for the run's token, which holds
/// calls under Ask for an approval, so the agent doesn't ask first (that would make two cards);
/// tools that are Off stay off here too.
pub fn harness_rules(rules: &Rules) -> Rules {
    let mut out = Rules::new();
    for (key, rule) in rules.iter() {
        if key == "*" || is_sandbox_rule_key(key) {
            out.set(key, rule);
        } else if rule == Rule::Off {
            out.set(format!("{OTTERFLO_SERVER}:{key}"), Rule::Off);
        }
    }
    out.set(format!("{OTTERFLO_SERVER}:*"), Rule::Allowed);
    out
}

/// The rule `rules` give the tool a rule key names: the key's own rule, else what that tool falls
/// back to (`rule_for`). A bare MCP tool name is taken as the Otterflo server's tool.
fn rule_of_key(key: &str, rules: &Rules) -> Rule {
    if let Some(rule) = rules.get(key) {
        return rule;
    }
    // No default: most tools ask.
    if key == "*" {
        return Rule::Ask;
    }
    let tool = match key.split_once(':') {
        Some((server, tool)) if !server.is_empty() => ToolRef::new(tool, tool, server),
        _ if is_sandbox_rule_key(key) => {
            let name = key.to_lowercase();
            ToolRef::sandbox(&name, catalog().rule_key_of(&name))
        }
        _ => ToolRef::new(key, key, OTTERFLO_SERVER),
    };
    rule_for(&tool, rules)
}

/// What a planning run's agent config is written from (contracts/agent-runs.md, "Plan first"):
/// for every key of the rules now and after approval, the rule both give it, or Ask where they
/// differ, or Off where it is Off after approval. So no Off of planning's outlasts the approval,
/// and no Allowed of approval's skips a question while the run plans: every call whose rule
/// changes at approval comes to the runner, which answers by the live rules.
pub fn planning_rules(now: &Rules, after: &Rules) -> Rules {
    let mut merged = Rules::new();
    for (key, _) in now.iter().chain(after.iter()) {
        if merged.get(key).is_some() {
            continue;
        }
        let (planning, approved) = (rule_of_key(key, now), rule_of_key(key, after));
        let rule = if planning == approved {
            planning
        } else if approved == Rule::Off {
            Rule::Off
        } else {
            Rule::Ask
        };
        merged.set(key, rule);
    }
    merged
}

/// The rules a planning run's own tools follow now (contracts/agent-runs.md, "Plan first"): the
/// API's planning rules, with the sandbox tools that only read (and `webfetch`) written out as
/// they resolve there, and `*` Off. So a tool with no rule of its own that doesn't only read (an
/// agent's own tool Otterflo doesn't know, another MCP server's) is held back until the plan is
/// approved, whatever `*` allows (Full access).
pub fn planning_now(rules: &Rules) -> Rules {
    let mut now = rules.clone();
    for key in ["read", "glob", "grep", "skill", "webfetch"] {
        if now.get(key).is_none() {
            now.set(key, rule_for(&ToolRef::sandbox(key, key), rules));
        }
    }
    now.set("*", Rule::Off);
    now
}

/// How long a call the plan holds back waits for the approval's `rules` control, when a call the
/// MCP server held for the run (its plan card) was answered within RECENT_ANSWER: the approval
/// and the agent's next call can cross, and a remote runner hears controls through its poll.
pub const PLAN_WAIT: Duration = Duration::from_secs(30);

/// A held call answered this recently may be the plan's approval, still on its way. With none, a
/// call the plan holds back is refused at once: no approval is coming.
pub const RECENT_ANSWER: Duration = Duration::from_secs(60);

/// What the agent hears when its plan holds a call back: the same whether its plan is still to be
/// approved or its approval hasn't reached the sandbox yet, which the runner can't tell apart.
pub const PLAN_REFUSAL: &str = "Changes wait until your plan is approved. If propose_plan already answered \"Approved. Go ahead.\", try again in a moment; if not, research with tools that only read, then call propose_plan.";

/// A run's rules as they are now (contracts/agent-runs.md, "Plan first"), shared by its clones:
/// the agent's permission requests and its pushes read them at each call, and the `rules` control
/// replaces them mid-run.
#[derive(Clone)]
pub struct LiveRules(Arc<watch::Sender<LiveState>>);

struct LiveState {
    rules: Rules,
    /// While the run plans: the rules it gets once its plan is approved.
    after_plan: Option<Rules>,
    /// When a call the MCP server held for the run was last answered (`release`): a plan approved
    /// then may still be on its way.
    answered_at: Option<tokio::time::Instant>,
}

/// A call's rule under a run's live rules.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Checked {
    Rule(Rule),
    /// Off now but not once the plan is approved: the run's plan holds it back.
    WaitsForPlan,
}

impl LiveRules {
    /// `after_plan`: while the run plans, the rules it gets once its plan is approved. Its rules
    /// now are then `planning_now`'s: no `*` lets a tool through before the plan is approved.
    pub fn new(rules: Rules, after_plan: Option<Rules>) -> Self {
        let rules = match after_plan {
            Some(_) => planning_now(&rules),
            None => rules,
        };
        Self(Arc::new(watch::Sender::new(LiveState {
            rules,
            after_plan,
            answered_at: None,
        })))
    }

    /// A call the MCP server held for the run was answered (`release`): perhaps the plan card, whose
    /// approval's `rules` control then follows.
    pub fn answered(&self) {
        self.0
            .send_modify(|state| state.answered_at = Some(tokio::time::Instant::now()));
    }

    /// The rules now.
    pub fn rules(&self) -> Rules {
        self.0.borrow().rules.clone()
    }

    /// While the run plans: the rules it gets once its plan is approved.
    pub fn after_plan(&self) -> Option<Rules> {
        self.0.borrow().after_plan.clone()
    }

    /// The `rules` control: the run's rules from now on. It no longer plans.
    pub fn set(&self, rules: Rules) {
        self.0.send_modify(|state| {
            state.rules = rules;
            state.after_plan = None;
        });
    }

    /// The rule `of` reads from the rules now. A call the plan holds back is refused at once,
    /// unless a held call was answered within RECENT_ANSWER: then it waits up to PLAN_WAIT for
    /// the approval, read again whenever the rules change.
    pub async fn check(&self, of: impl Fn(&Rules) -> Rule) -> Checked {
        let mut seen = self.0.subscribe();
        let mut deadline = None;
        loop {
            let (checked, answered_at) = {
                let live = seen.borrow_and_update();
                let rule = of(&live.rules);
                let checked = match &live.after_plan {
                    Some(after) if rule == Rule::Off && of(after) != Rule::Off => {
                        Checked::WaitsForPlan
                    }
                    _ => Checked::Rule(rule),
                };
                (checked, live.answered_at)
            };
            if checked != Checked::WaitsForPlan {
                return checked;
            }
            let now = tokio::time::Instant::now();
            let until = *deadline.get_or_insert(match answered_at {
                Some(at) if now.duration_since(at) <= RECENT_ANSWER => now + PLAN_WAIT,
                _ => now,
            });
            if until <= now
                || !matches!(
                    tokio::time::timeout_at(until, seen.changed()).await,
                    Ok(Ok(()))
                )
            {
                return checked;
            }
        }
    }
}

#[cfg(test)]
pub(crate) fn rules(entries: &[(&str, Rule)]) -> Rules {
    entries.iter().map(|(key, rule)| (*key, *rule)).collect()
}

#[cfg(test)]
mod tests {
    use super::Rule::{Allowed, Ask, Off};
    use super::*;

    const OTTERFLO: [&str; 1] = ["otterflo"];

    /// OpenCode's own evaluation: the last rule whose action and resource match wins; none asks.
    fn evaluate(plan: &[PermissionRule], action: &str, resource: &str) -> &'static str {
        plan.iter()
            .rev()
            .find(|rule| wildcard(action, &rule.action) && wildcard(resource, &rule.resource))
            .map(|rule| rule.effect)
            .unwrap_or("ask")
    }

    fn eval(plan: &PermissionPlan, action: &str) -> &'static str {
        evaluate(&plan.permissions, action, "x")
    }

    #[test]
    fn maps_allowed_ask_and_off_with_the_default_first() {
        let plan = plan_permissions(
            &rules(&[
                ("*", Ask),
                ("shell", Allowed),
                ("edit", Off),
                ("write_file", Ask),
            ]),
            OTTERFLO,
        );
        assert_eq!(plan.permissions[0], PermissionRule::new("*", "*", "ask"));
        assert_eq!(eval(&plan, "shell"), "allow");
        assert_eq!(
            evaluate(&plan.permissions, "edit", "/workspace/a.md"),
            "deny"
        );
        assert_eq!(eval(&plan, "otterflo_write_file"), "ask");
        assert_eq!(eval(&plan, "otterflo_read_file"), "ask");
        assert_eq!(eval(&plan, "webfetch"), "ask");
    }

    #[test]
    fn asks_for_everything_without_a_default() {
        assert_eq!(
            plan_permissions(&Rules::new(), []).permissions[0],
            PermissionRule::new("*", "*", "ask")
        );
    }

    #[test]
    fn glob_grep_and_skill_follow_read_unless_set() {
        let plan = plan_permissions(&rules(&[("*", Ask), ("read", Allowed), ("grep", Off)]), []);
        assert_eq!(eval(&plan, "read"), "allow");
        assert_eq!(eval(&plan, "glob"), "allow");
        assert_eq!(eval(&plan, "skill"), "allow");
        assert_eq!(eval(&plan, "grep"), "deny");
    }

    #[test]
    fn accepts_other_names_for_shell_and_edit() {
        let plan = plan_permissions(&rules(&[("bash", Allowed), ("write", Off)]), []);
        assert_eq!(eval(&plan, "shell"), "allow");
        assert_eq!(eval(&plan, "edit"), "deny");
    }

    #[test]
    fn a_qualified_mcp_rule_wins_over_a_bare_one() {
        let plan = plan_permissions(
            &rules(&[
                ("*", Allowed),
                ("create_issue", Ask),
                ("github:create_issue", Off),
                ("otterflo:*", Ask),
            ]),
            ["otterflo", "github"],
        );
        assert_eq!(eval(&plan, "github_create_issue"), "deny");
        assert_eq!(eval(&plan, "otterflo_create_issue"), "ask");
        assert_eq!(eval(&plan, "otterflo_list_files"), "ask");
        assert_eq!(eval(&plan, "github_list_repos"), "allow");
    }

    #[test]
    fn always_turns_off_the_tools_that_make_no_sense_in_a_run() {
        let plan = plan_permissions(&rules(&[("*", Allowed)]), OTTERFLO);
        for action in [
            "execute",
            "browser",
            "question",
            "subagent",
            "opencode_session_move",
        ] {
            assert_eq!(eval(&plan, action), "deny", "{action}");
        }
        assert_eq!(eval(&plan, "external_directory"), "allow");
        // They come after the run's own rules, so no rule can turn them back on.
        let fixed = fixed_rules();
        let first = plan
            .permissions
            .iter()
            .position(|rule| *rule == fixed[0])
            .unwrap();
        assert_eq!(
            &plan.permissions[first..first + fixed.len()],
            fixed.as_slice()
        );
        assert!(
            !plan.permissions[..first]
                .iter()
                .any(|rule| rule.action == "execute")
        );
    }

    #[test]
    fn tools_that_only_read_run_when_there_is_no_rule() {
        let plan = plan_permissions(&Rules::new(), OTTERFLO);
        assert_eq!(eval(&plan, "read"), "allow");
        assert_eq!(eval(&plan, "grep"), "allow");
        assert_eq!(eval(&plan, "otterflo_read_file"), "allow");
        assert_eq!(eval(&plan, "otterflo_workspace_map"), "allow");
        assert_eq!(eval(&plan, "otterflo_get_helper_result"), "allow");
        // Commands and edits stay in the sandbox: they run too.
        assert_eq!(eval(&plan, "shell"), "allow");
        assert_eq!(eval(&plan, "edit"), "allow");
        // The sandbox's internet is Off unless a rule allows it, as the API has it.
        assert_eq!(eval(&plan, "webfetch"), "deny");
        // A default rule covers reads too.
        assert_eq!(
            eval(
                &plan_permissions(&rules(&[("*", Ask)]), OTTERFLO),
                "otterflo_read_file"
            ),
            "ask"
        );
    }

    /// tools.json is the API's catalog: with no rule and no `*`, every tool it lists follows the
    /// API's default for it, and a tool it doesn't list asks. The API's test writes the file; this
    /// reads it as the runner does.
    #[test]
    fn falls_back_on_the_apis_defaults_from_tools_json() {
        let file: serde_json::Value = serde_json::from_str(TOOLS_JSON).unwrap();
        let tools = file["tools"].as_object().unwrap();
        assert!(tools.len() > 60);
        for (key, tool) in tools {
            let default: Rule = serde_json::from_value(tool["default"].clone()).unwrap();
            let named = match tool["source"].as_str().unwrap() {
                "sandbox" => ToolRef::sandbox(key, key),
                source => ToolRef::new(key, key, source),
            };
            assert_eq!(rule_for(&named, &Rules::new()), default, "{key}");
            // `*` holds over every default.
            assert_eq!(rule_for(&named, &rules(&[("*", Off)])), Off, "{key}");
        }
        // The catalog's read-only Otterflo tools are the ones OpenCode's config lets through.
        let read_only: Vec<&str> = catalog().otterflo_read_only().collect();
        assert!(read_only.contains(&"read_file") && read_only.contains(&"recall"));
        assert!(!read_only.contains(&"write_file") && !read_only.contains(&"read"));
        // An agent's own tool and an MCP server's that the catalog doesn't list ask; so does the
        // agents' web search, which no default of the API's covers.
        for tool in [
            ToolRef::sandbox("websearch", "websearch"),
            ToolRef::sandbox("external_directory", "external_directory"),
            ToolRef::new("todowrite", "todowrite", "opencode"),
            ToolRef::new("read_file", "read_file", "github"),
            ToolRef::new("propose_plan", "propose_plan", OTTERFLO_SERVER),
        ] {
            assert_eq!(rule_for(&tool, &Rules::new()), Ask, "{tool:?}");
        }
        // OpenCode's actions for sandbox tools are the catalog's sandbox rule keys.
        for action in SANDBOX_TOOLS {
            assert_eq!(tools[action]["source"], "sandbox", "{action}");
        }
        for key in [
            "shell",
            "bash",
            "write",
            "patch",
            "git_push",
            "git_force_push",
            "websearch",
            "external_directory",
            "WebFetch",
        ] {
            assert!(is_sandbox_rule_key(key), "{key}");
        }
        for key in ["write_file", "*", "github:create_issue", "propose_plan"] {
            assert!(!is_sandbox_rule_key(key), "{key}");
        }
        // Agents' names for their tools, the ACP kinds and the arguments that name files.
        let names = catalog();
        assert_eq!(names.sandbox_tool_named("exec_command"), Some("shell"));
        assert_eq!(names.sandbox_tool_named("apply_patch"), Some("patch"));
        assert_eq!(names.sandbox_tool_named("Bash"), None);
        assert_eq!(names.sandbox_tool_of_kind("fetch"), Some("webfetch"));
        assert!(names.is_path_arg("file_path") && names.is_path_arg("newPath"));
        assert!(!names.is_path_arg("command") && !names.is_path_arg("locations"));
        // Media types by extension, the text ones first.
        assert_eq!(
            names.media_type("notes.MD"),
            Some("text/markdown; charset=utf-8")
        );
        assert_eq!(
            names.media_type("csv/data.csv"),
            Some("text/csv; charset=utf-8")
        );
        assert_eq!(
            names.media_type("build.cjs"),
            Some("text/javascript; charset=utf-8")
        );
        assert_eq!(names.media_type("chart.png"), Some("image/png"));
        assert_eq!(names.media_type("logs.tar.gz"), Some("application/gzip"));
        assert_eq!(names.media_type("Makefile"), None);
        assert_eq!(names.media_type("data.unknown"), None);
    }

    /// The largest MCP call a relay takes is the API's own limit for an MCP request (tools.json's
    /// `limits`, from apps/api/src/mcp/lib/mcp-body.ts).
    #[test]
    fn relays_mcp_calls_up_to_the_apis_limit() {
        let file: serde_json::Value = serde_json::from_str(TOOLS_JSON).unwrap();
        assert_eq!(
            file["limits"]["mcpCallBytes"],
            crate::proxy::MAX_MCP_CALL_BYTES
        );
    }

    #[test]
    fn keeps_the_run_config_out_of_the_file_tools() {
        let plan = plan_permissions(&rules(&[("*", Allowed)]), []);
        assert_eq!(
            evaluate(&plan.permissions, "read", "/etc/otterflo/opencode.json"),
            "deny"
        );
        assert_eq!(
            evaluate(&plan.permissions, "edit", "/etc/otterflo/opencode.json"),
            "deny"
        );
        assert_eq!(
            evaluate(&plan.permissions, "read", "/workspace/notes.md"),
            "allow"
        );
    }

    #[test]
    fn adds_no_path_rule_for_a_tool_that_is_off() {
        let plan = plan_permissions(&rules(&[("*", Allowed), ("edit", Off)]), []);
        let last = plan
            .permissions
            .iter()
            .rev()
            .find(|rule| rule.action == "edit")
            .unwrap();
        assert_eq!(*last, PermissionRule::new("edit", "*", "deny"));
    }

    #[test]
    fn mirrors_denies_as_policies() {
        let plan = plan_permissions(&rules(&[("*", Off), ("shell", Ask)]), []);
        assert_eq!(
            plan.policies[0],
            Policy {
                action: "tool.use".into(),
                resource: "*".into(),
                effect: "deny"
            }
        );
        assert_eq!(
            plan.policies[1],
            Policy {
                action: "tool.use".into(),
                resource: "shell:*".into(),
                effect: "allow"
            }
        );
        assert!(plan.policies.contains(&Policy {
            action: "tool.use".into(),
            resource: "subagent:*".into(),
            effect: "deny"
        }));
        // Policies never allow anything before a deny.
        let open = plan_permissions(&rules(&[("*", Allowed)]), []);
        assert_eq!(
            open.policies[0],
            Policy {
                action: "tool.use".into(),
                resource: "execute:*".into(),
                effect: "deny"
            }
        );
    }

    #[test]
    fn ignores_values_that_are_not_rules() {
        let parsed: Rules =
            serde_json::from_str(r#"{"shell":"yes","*":"maybe","read":"allowed"}"#).unwrap();
        assert_eq!(parsed, rules(&[("read", Allowed)]));
        let plan = plan_permissions(&parsed, []);
        assert_eq!(eval(&plan, "shell"), "allow");
        assert_eq!(eval(&plan, "webfetch"), "deny");
        assert_eq!(plan.permissions[0], PermissionRule::new("*", "*", "ask"));
    }

    #[test]
    fn keeps_the_order_the_api_sent() {
        let parsed: Rules =
            serde_json::from_str(r#"{"write_file":"allowed","*":"ask","read":"allowed"}"#).unwrap();
        assert_eq!(
            parsed.iter().map(|(key, _)| key).collect::<Vec<_>>(),
            ["write_file", "*", "read"]
        );
        assert_eq!(
            serde_json::to_string(&parsed).unwrap(),
            r#"{"write_file":"allowed","*":"ask","read":"allowed"}"#
        );
    }

    #[test]
    fn normalizes_server_names_and_keeps_them_unique() {
        let names = mcp_server_names(["otterflo", "my server", "my_server", "opencode"]);
        let values: Vec<&str> = names.iter().map(|(_, name)| name.as_str()).collect();
        assert_eq!(
            values,
            ["otterflo", "my_server", "my_server-2", "opencode-mcp"]
        );
    }

    #[test]
    fn names_sandbox_tools_mcp_tools_and_the_rest() {
        assert_eq!(
            tool_ref("shell", OTTERFLO),
            ToolRef::new("shell", "shell", "sandbox")
        );
        assert_eq!(
            tool_ref("write", OTTERFLO),
            ToolRef::new("edit", "write", "sandbox")
        );
        assert_eq!(
            tool_ref("otterflo_write_file", OTTERFLO),
            ToolRef::new("write_file", "write_file", "otterflo")
        );
        assert_eq!(
            tool_ref("mystery", OTTERFLO),
            ToolRef::new("mystery", "mystery", "opencode")
        );
    }

    #[test]
    fn looks_up_the_most_specific_rule_first() {
        let r = rules(&[
            ("*", Ask),
            ("read", Allowed),
            ("bash", Off),
            ("otterflo:write_file", Off),
            ("write_file", Allowed),
        ]);
        assert_eq!(rule_for(&ToolRef::sandbox("grep", "grep"), &r), Allowed);
        assert_eq!(rule_for(&ToolRef::sandbox("shell", "shell"), &r), Off);
        assert_eq!(
            rule_for(&ToolRef::new("write_file", "write_file", "otterflo"), &r),
            Off
        );
        assert_eq!(
            rule_for(&ToolRef::new("write_file", "write_file", "github"), &r),
            Allowed
        );
        assert_eq!(
            rule_for(&ToolRef::new("mystery", "mystery", "agent"), &Rules::new()),
            Ask
        );
    }

    #[test]
    fn pushes_run_with_no_rule_but_a_saved_one_or_a_default_holds() {
        let push = ToolRef::sandbox("git_push", "git_push");
        assert_eq!(rule_for(&push, &Rules::new()), Allowed);
        assert_eq!(rule_for(&push, &rules(&[("git_push", Ask)])), Ask);
        assert_eq!(rule_for(&push, &rules(&[("git_push", Off)])), Off);
        assert_eq!(rule_for(&push, &rules(&[("*", Ask)])), Ask);
        // Only the sandbox's push: an MCP tool of the same name follows the usual default.
        assert_eq!(
            rule_for(
                &ToolRef::new("git_push", "git_push", "agent"),
                &Rules::new()
            ),
            Ask
        );
    }

    #[test]
    fn commands_and_edits_run_with_no_rule_but_a_saved_one_or_a_default_holds() {
        for (name, key) in [("shell", "shell"), ("edit", "edit"), ("write", "edit")] {
            let tool = ToolRef::sandbox(name, key);
            assert_eq!(rule_for(&tool, &Rules::new()), Allowed, "{name}");
            assert_eq!(rule_for(&tool, &rules(&[("*", Ask)])), Ask, "{name}");
            assert_eq!(rule_for(&tool, &rules(&[("*", Off)])), Off, "{name}");
            assert_eq!(rule_for(&tool, &rules(&[(key, Ask)])), Ask, "{name}");
            assert_eq!(rule_for(&tool, &rules(&[(key, Off)])), Off, "{name}");
        }
        assert_eq!(
            rule_for(
                &ToolRef::sandbox("shell", "shell"),
                &rules(&[("bash", Ask)])
            ),
            Ask
        );
        // Fetching is Off with no rule, as the API has it: a sandbox can't ask before each
        // connection. A default still holds.
        assert_eq!(
            rule_for(&ToolRef::sandbox("webfetch", "webfetch"), &Rules::new()),
            Off
        );
        assert_eq!(
            rule_for(
                &ToolRef::sandbox("webfetch", "webfetch"),
                &rules(&[("*", Allowed)])
            ),
            Allowed
        );
    }

    #[test]
    fn a_rewrite_follows_the_stricter_of_the_two_push_rules() {
        // Nothing set: a push runs, a rewrite asks.
        assert_eq!(forced_push_rule(&Rules::new()), Ask);
        assert_eq!(
            forced_push_rule(&rules(&[("git_force_push", Allowed)])),
            Allowed
        );
        assert_eq!(forced_push_rule(&rules(&[("*", Allowed)])), Allowed);
        assert_eq!(forced_push_rule(&rules(&[("*", Off)])), Off);
        assert_eq!(
            forced_push_rule(&rules(&[("git_push", Off), ("git_force_push", Allowed)])),
            Off
        );
        assert_eq!(
            forced_push_rule(&rules(&[("git_push", Ask), ("git_force_push", Allowed)])),
            Ask
        );
        assert_eq!(forced_push_rule(&rules(&[("git_force_push", Off)])), Off);
        assert_eq!(stricter(Allowed, Ask), Ask);
        assert_eq!(stricter(Off, Allowed), Off);
        assert_eq!(stricter(Allowed, Allowed), Allowed);
    }

    #[test]
    fn harness_keeps_sandbox_tools_and_leaves_mcp_tools_to_the_mcp_server() {
        let r = rules(&[
            ("shell", Ask),
            ("edit", Allowed),
            ("bash", Off),
            ("*", Ask),
            ("write_file", Ask),
            ("read_file", Allowed),
            ("restore_version", Off),
        ]);
        assert_eq!(
            harness_rules(&r),
            rules(&[
                ("shell", Ask),
                ("edit", Allowed),
                ("bash", Off),
                ("*", Ask),
                ("otterflo:restore_version", Off),
                ("otterflo:*", Allowed),
            ])
        );
    }

    #[test]
    fn matches_wildcards() {
        assert!(wildcard("opencode_session_move", "opencode_*"));
        assert!(wildcard("anything", "*"));
        assert!(wildcard("/etc/otterflo/opencode.json", "/etc/otterflo/*"));
        assert!(wildcard("ab", "a?"));
        assert!(!wildcard("shell", "edit"));
        assert!(!wildcard("otterflo_read_file", "github_*"));
    }

    /// contracts/agent-runs.md, "Plan first": a planning run's config keeps what planning and
    /// approval agree on, asks where they differ, and keeps an Off of approval's.
    #[test]
    fn a_planning_runs_config_asks_for_every_call_whose_rule_changes_at_approval() {
        let now = rules(&[
            ("*", Ask),
            ("shell", Off),
            ("edit", Off),
            ("read", Allowed),
            ("webfetch", Ask),
            ("git_push", Off),
            ("git_force_push", Off),
            ("write_file", Off),
            ("restore_version", Off),
        ]);
        let after = rules(&[
            ("*", Ask),
            ("shell", Allowed),
            ("edit", Ask),
            ("read", Allowed),
            ("webfetch", Ask),
            ("git_push", Allowed),
            ("git_force_push", Ask),
            ("write_file", Allowed),
            ("restore_version", Off),
        ]);
        let merged = planning_rules(&now, &after);
        assert_eq!(
            merged,
            rules(&[
                ("*", Ask),
                ("shell", Ask),
                ("edit", Ask),
                ("read", Allowed),
                ("webfetch", Ask),
                ("git_push", Ask),
                ("git_force_push", Ask),
                ("write_file", Ask),
                ("restore_version", Off),
            ])
        );
        // Every tool, named or not: the rule both give it, Off when approval's is, else Ask.
        let expected = |planning: Rule, approved: Rule| match (planning, approved) {
            _ if planning == approved => planning,
            (_, Off) => Off,
            _ => Ask,
        };
        for tool in [
            ToolRef::sandbox("shell", "shell"),
            ToolRef::sandbox("write", "edit"),
            ToolRef::sandbox("grep", "grep"),
            ToolRef::sandbox("webfetch", "webfetch"),
            ToolRef::sandbox("git_push", "git_push"),
            ToolRef::new("write_file", "write_file", "otterflo"),
            ToolRef::new("read_file", "read_file", "otterflo"),
            ToolRef::new("propose_plan", "propose_plan", "otterflo"),
            ToolRef::new("restore_version", "restore_version", "otterflo"),
            ToolRef::new("create_issue", "create_issue", "github"),
        ] {
            assert_eq!(
                rule_for(&tool, &merged),
                expected(rule_for(&tool, &now), rule_for(&tool, &after)),
                "{tool:?}"
            );
        }
        // The harness keeps no Off of planning's: the MCP server holds its own tools back. Pushes
        // are the sandbox's own keys (the git proxy reads them), never an MCP tool's.
        assert_eq!(
            harness_rules(&merged),
            rules(&[
                ("*", Ask),
                ("shell", Ask),
                ("edit", Ask),
                ("read", Allowed),
                ("webfetch", Ask),
                ("git_push", Ask),
                ("git_force_push", Ask),
                ("otterflo:restore_version", Off),
                ("otterflo:*", Allowed),
            ])
        );

        // A key one side doesn't name follows what that side gives the tool: another name for
        // it, `read` for grep.
        assert_eq!(
            planning_rules(
                &rules(&[("bash", Off), ("grep", Off), ("read", Allowed)]),
                &rules(&[("shell", Allowed), ("read", Allowed)]),
            ),
            rules(&[
                ("bash", Ask),
                ("grep", Ask),
                ("read", Allowed),
                ("shell", Ask)
            ])
        );
        assert_eq!(
            planning_rules(
                &rules(&[("webfetch", Allowed)]),
                &rules(&[("webfetch", Off)])
            ),
            rules(&[("webfetch", Off)])
        );
        // A side without a default: most of its tools ask.
        assert_eq!(
            planning_rules(&rules(&[("*", Allowed)]), &Rules::new()),
            rules(&[("*", Ask)])
        );
        assert_eq!(
            planning_rules(&Rules::new(), &rules(&[("*", Off)])),
            rules(&[("*", Off)])
        );
    }

    /// contracts/agent-runs.md, "Plan first": a call the plan holds back waits for the approval's
    /// rules, which can land while it waits, and is refused for the plan when none come.
    #[tokio::test(start_paused = true)]
    async fn a_call_the_plan_holds_back_waits_for_the_approval() {
        let shell = |rules: &Rules| rule_for(&ToolRef::sandbox("shell", "shell"), rules);
        let read = |rules: &Rules| rule_for(&ToolRef::sandbox("read", "read"), rules);
        let fetch = |rules: &Rules| rule_for(&ToolRef::sandbox("webfetch", "webfetch"), rules);
        let mystery = |rules: &Rules| rule_for(&ToolRef::new("mystery", "mystery", "agent"), rules);
        let approved = rules(&[
            ("*", Allowed),
            ("shell", Allowed),
            ("read", Allowed),
            ("webfetch", Off),
        ]);
        let planning = rules(&[
            ("*", Allowed),
            ("shell", Off),
            ("read", Allowed),
            ("webfetch", Off),
        ]);
        let live = LiveRules::new(planning.clone(), Some(approved.clone()));
        // Its rules now hold back what no rule of its own allows: Full access's `*` lets nothing through.
        assert_eq!(live.rules(), planning_now(&planning));
        assert_eq!(live.rules().get("*"), Some(Off));
        // Reads, and tools that stay Off once the plan is approved, answer at once.
        let started = tokio::time::Instant::now();
        assert_eq!(live.check(read).await, Checked::Rule(Allowed));
        assert_eq!(live.check(fetch).await, Checked::Rule(Off));
        // No held call answered, so no approval is on its way: refused for the plan at once,
        // an agent's own tool Otterflo doesn't know included.
        assert_eq!(live.check(shell).await, Checked::WaitsForPlan);
        assert_eq!(live.check(mystery).await, Checked::WaitsForPlan);
        assert_eq!(started.elapsed(), Duration::ZERO);
        // The plan card was answered: the approval lands while the next call waits, and it goes
        // by the approved rules.
        live.answered();
        let approving = live.clone();
        let rules_then = approved.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(2)).await;
            approving.set(rules_then);
        });
        let waited = tokio::time::Instant::now();
        assert_eq!(live.check(shell).await, Checked::Rule(Allowed));
        assert!(waited.elapsed() < PLAN_WAIT);
        assert_eq!(live.after_plan(), None);
        assert_eq!(live.rules().get("shell"), Some(Allowed));
        assert_eq!(live.check(mystery).await, Checked::Rule(Allowed));
        // No longer planning: an Off is refused at once.
        live.set(rules(&[("shell", Off)]));
        let now = tokio::time::Instant::now();
        assert_eq!(live.check(shell).await, Checked::Rule(Off));
        assert_eq!(now.elapsed(), Duration::ZERO);

        // A card answered with no approval (Change plan): the call waits PLAN_WAIT, then is refused.
        let changed = LiveRules::new(planning.clone(), Some(approved.clone()));
        changed.answered();
        let waited = tokio::time::Instant::now();
        assert_eq!(changed.check(shell).await, Checked::WaitsForPlan);
        assert!(waited.elapsed() >= PLAN_WAIT);
        // An answer longer ago than RECENT_ANSWER brings nothing more: refused at once again.
        tokio::time::sleep(RECENT_ANSWER).await;
        let again = tokio::time::Instant::now();
        assert_eq!(changed.check(shell).await, Checked::WaitsForPlan);
        assert_eq!(again.elapsed(), Duration::ZERO);
    }

    /// contracts/agent-runs.md, "Plan first": a planning run's own tools write out its reads and
    /// webfetch as they resolve, then hold back everything else with no rule of its own.
    #[test]
    fn a_planning_runs_rules_now_keep_reads_and_hold_back_unknown_tools() {
        let now = planning_now(&rules(&[("*", Allowed), ("read", Allowed), ("shell", Off)]));
        assert_eq!(
            now,
            rules(&[
                ("*", Off),
                ("read", Allowed),
                ("shell", Off),
                ("glob", Allowed),
                ("grep", Allowed),
                ("skill", Allowed),
                ("webfetch", Allowed),
            ])
        );
        assert_eq!(
            rule_for(&ToolRef::new("todo", "todo", "opencode"), &now),
            Off
        );
        assert_eq!(
            rule_for(
                &ToolRef::new("create_issue", "create_issue", "linear"),
                &now
            ),
            Off
        );
        assert_eq!(rule_for(&ToolRef::sandbox("grep", "grep"), &now), Allowed);
        // The Otterflo server's own tools are the MCP server's to hold back.
        assert_eq!(
            rule_for(
                &ToolRef::new("write_file", "write_file", OTTERFLO_SERVER),
                &harness_rules(&now)
            ),
            Allowed
        );
    }
}
