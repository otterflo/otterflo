//! A run's secrets (contracts/secrets.md): environment variables of its agent's process, and
//! masked in everything the run sends back.
//!
//! The context names the secrets a run may get (`secrets`). Right before the agent starts,
//! `open` asks the person for each one a chat run must ask for (a `use_secret` card), fetches
//! the values over the internal API and registers them here by run id, like the checkouts in
//! `git_worktree`. The agent's process gets them (`add_env`, where acp.rs spawns it), and the
//! run's events are masked with them (`mask_value`, `mask_text`, and `hold_back` for streamed
//! text, in events.rs) until `forget`. Values live in this process's memory only: never in
//! records, Redis or logs.

use crate::api::Api;
use crate::harness::{ApprovalRequest, Callbacks};
use crate::protocol::{Decision, RunContext};
use crate::text::truncate;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fmt;
use std::sync::{Arc, LazyLock, Mutex};

/// The rule key of a chat's card for a secret (contracts/secrets.md, "Chats").
pub const USE_SECRET: &str = "use_secret";
/// The shortest value a run is given: a shorter one couldn't be masked without hiding ordinary
/// words. The API refuses to save one.
pub const MIN_VALUE_CHARS: usize = 8;
const MAX_NAME_CHARS: usize = 128;

/// One of the context's `secrets`: what the run may get, without its value.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SecretRef {
    /// The environment variable, such as STRIPE_SECRET_KEY.
    pub name: String,
    /// Opaque to the runner: what it sends back for the value.
    pub value_ref: String,
    /// A chat run's secret: its person is asked first.
    pub ask: bool,
    /// The path it is set for, or None for the whole workspace, for the card's words.
    pub scope: Option<String>,
}

/// `POST /internal/runs/:runId/secrets`.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SecretValues {
    pub secrets: Vec<SecretValue>,
    pub refused: Vec<RefusedSecret>,
}

/// A value, in memory only: never log it.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecretValue {
    pub name: String,
    #[serde(default)]
    pub value_ref: String,
    pub value: String,
}

impl fmt::Debug for SecretValue {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SecretValue")
            .field("name", &self.name)
            .field("value_ref", &self.value_ref)
            .field("value", &"[hidden]")
            .finish()
    }
}

/// A secret the API didn't give: `not_allowed`, `not_approved`, `unreadable`, or, for a server's
/// run, `not_on_servers` (contracts/run-locations.md, "Secrets on a server").
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RefusedSecret {
    pub name: String,
    pub value_ref: String,
    pub reason: String,
    /// The API's own words for why, such as "Acme doesn't send secrets to personal servers".
    pub message: Option<String>,
}

// --- Masking -----------------------------------------------------------------------------------

/// Replaces values with `[secret: NAME]`.
#[derive(Clone, Default)]
pub struct Mask {
    /// (what to find, what it becomes), longest first.
    patterns: Vec<(String, String)>,
}

impl fmt::Debug for Mask {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Mask({} patterns)", self.patterns.len())
    }
}

impl Mask {
    /// A mask for (name, value) pairs: each value, and its JSON-escaped form when that differs.
    pub fn new<'a>(values: impl IntoIterator<Item = (&'a str, &'a str)>) -> Mask {
        let mut patterns: Vec<(String, String)> = Vec::new();
        let mut seen = HashSet::new();
        for (name, value) in values {
            let replacement = format!("[secret: {name}]");
            let escaped = serde_json::to_string(value)
                .ok()
                .and_then(|quoted| Some(quoted.get(1..quoted.len().checked_sub(1)?)?.to_string()))
                .unwrap_or_default();
            for pattern in [value.to_string(), escaped] {
                if !pattern.is_empty() && seen.insert(pattern.clone()) {
                    patterns.push((pattern, replacement.clone()));
                }
            }
        }
        patterns.sort_by_key(|(pattern, _)| std::cmp::Reverse(pattern.len()));
        Mask { patterns }
    }

    pub fn is_empty(&self) -> bool {
        self.patterns.is_empty()
    }

    /// The earliest value in `text` (the longest where two start together): its start, length
    /// and replacement.
    fn next_match(&self, text: &str) -> Option<(usize, usize, &str)> {
        let mut best: Option<(usize, usize, &str)> = None;
        for (pattern, replacement) in &self.patterns {
            if let Some(start) = text.find(pattern.as_str())
                && best
                    .is_none_or(|(at, len, _)| start < at || (start == at && pattern.len() > len))
            {
                best = Some((start, pattern.len(), replacement));
            }
        }
        best
    }

    /// `text` with every value replaced; borrowed when it holds none.
    pub fn text<'a>(&self, text: &'a str) -> Cow<'a, str> {
        if self.next_match(text).is_none() {
            return Cow::Borrowed(text);
        }
        let mut out = String::with_capacity(text.len());
        let mut rest = text;
        while let Some((start, len, replacement)) = self.next_match(rest) {
            out.push_str(&rest[..start]);
            out.push_str(replacement);
            rest = &rest[start + len..];
        }
        out.push_str(rest);
        Cow::Owned(out)
    }

    /// Every string in `value` masked, object keys included.
    pub fn value(&self, value: &mut Value) {
        if self.patterns.is_empty() {
            return;
        }
        match value {
            Value::String(text) => {
                if let Cow::Owned(masked) = self.text(text) {
                    *text = masked;
                }
            }
            Value::Array(items) => items.iter_mut().for_each(|item| self.value(item)),
            Value::Object(map) => {
                if map.keys().any(|key| self.next_match(key).is_some()) {
                    for (key, mut item) in std::mem::take(map) {
                        self.value(&mut item);
                        map.insert(self.text(&key).into_owned(), item);
                    }
                } else {
                    map.values_mut().for_each(|item| self.value(item));
                }
            }
            _ => {}
        }
    }

    /// Where the end of streamed `text` that could still turn out to be a value starts, so it
    /// waits for the next piece: `text.len()` when nothing needs to wait. The text before it is
    /// final, and masking it alone masks it as masking the whole would.
    pub fn hold_back(&self, text: &str) -> usize {
        if self.patterns.is_empty() {
            return text.len();
        }
        // Whole values are masked where they are: only what follows the last one can wait.
        let mut from = 0;
        while let Some((start, len, _)) = self.next_match(&text[from..]) {
            from += start + len;
        }
        for (i, _) in text[from..].char_indices() {
            let tail = &text[from + i..];
            let first = tail.as_bytes()[0];
            if self.patterns.iter().any(|(pattern, _)| {
                pattern.len() > tail.len()
                    && pattern.as_bytes()[0] == first
                    && pattern.starts_with(tail)
            }) {
                return from + i;
            }
        }
        text.len()
    }
}

// --- The runs' secrets, by run ---------------------------------------------------------------

struct RunSecrets {
    values: Vec<(String, String)>,
    mask: Mask,
}

static RUNS: LazyLock<Mutex<HashMap<String, Arc<RunSecrets>>>> = LazyLock::new(Default::default);

fn of_run(run_id: &str) -> Option<Arc<RunSecrets>> {
    RUNS.lock().unwrap().get(run_id).cloned()
}

/// The values a run got, as (name, value), until `forget`.
pub fn register(run_id: &str, values: Vec<(String, String)>) {
    if values.is_empty() {
        return;
    }
    let mask = Mask::new(
        values
            .iter()
            .map(|(name, value)| (name.as_str(), value.as_str())),
    );
    RUNS.lock()
        .unwrap()
        .insert(run_id.to_string(), Arc::new(RunSecrets { values, mask }));
}

/// Drops a run's values from memory, once its last event went out.
pub fn forget(run_id: &str) {
    RUNS.lock().unwrap().remove(run_id);
}

/// The run's secrets as environment variables.
pub fn env_for(run_id: &str) -> BTreeMap<String, String> {
    of_run(run_id)
        .map(|run| run.values.iter().cloned().collect())
        .unwrap_or_default()
}

/// Adds the run's secrets to its agent's process environment. A variable the agent already
/// gets (its model, its settings) is never replaced.
pub fn add_env(run_id: &str, env: &mut BTreeMap<String, String>) {
    if let Some(run) = of_run(run_id) {
        for (name, value) in &run.values {
            env.entry(name.clone()).or_insert_with(|| value.clone());
        }
    }
}

/// `text` with the run's values masked, and on a person's cloud machine token-shaped text too
/// (contracts/agent-runs.md, "Hardening"). Read as it is stored, without NUL, so a value with NUL
/// inside it is masked too; text holding NUL comes back without it.
pub fn mask_text<'a>(run_id: &str, text: &'a str) -> Cow<'a, str> {
    if text.contains('\0') {
        return Cow::Owned(mask_text(run_id, &text.replace('\0', "")).into_owned());
    }
    let masked = match of_run(run_id) {
        Some(run) => match run.mask.text(text) {
            Cow::Borrowed(_) => Cow::Borrowed(text),
            Cow::Owned(masked) => Cow::Owned(masked),
        },
        None => Cow::Borrowed(text),
    };
    if !crate::machines::is_machine_run(run_id) {
        return masked;
    }
    match masked {
        Cow::Borrowed(text) => crate::machines::mask_tokens(text),
        Cow::Owned(text) => Cow::Owned(crate::machines::mask_tokens(&text).into_owned()),
    }
}

/// Every string in `value`, keys included, without NUL and with the run's values masked, and on a
/// machine token-shaped text too. NUL goes first, as it would before the event is stored, so a
/// value with NUL inside it is masked too.
pub fn mask_value(run_id: &str, value: &mut Value) {
    crate::text::clean_value(value);
    if let Some(run) = of_run(run_id) {
        run.mask.value(value);
    }
    if crate::machines::is_machine_run(run_id) {
        crate::machines::mask_tokens_value(value);
    }
}

/// Where the run's streamed text must wait for its next piece (`Mask::hold_back`), and on a
/// machine where a token could have begun.
pub fn hold_back(run_id: &str, text: &str) -> usize {
    let held = match of_run(run_id) {
        Some(run) => run.mask.hold_back(text),
        None => text.len(),
    };
    if crate::machines::is_machine_run(run_id) {
        held.min(crate::machines::token_hold_back(text))
    } else {
        held
    }
}

// --- Opening a run's secrets -----------------------------------------------------------------

/// What `open` did: the variables the run got, and those it didn't, with why.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Opened {
    pub given: Vec<String>,
    pub not_given: Vec<(String, String)>,
}

/// An environment variable's name as the API allows it: `^[A-Z][A-Z0-9_]*$`.
fn is_env_name(name: &str) -> bool {
    let mut chars = name.chars();
    name.chars().count() <= MAX_NAME_CHARS
        && chars.next().is_some_and(|c| c.is_ascii_uppercase())
        && chars.all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
}

/// The API's reason, in words for the agent.
/// Why a secret wasn't given: the API's words when it sent some, else the reason's.
fn refusal_words(reason: &str, message: Option<&str>) -> String {
    if let Some(message) = message
        .map(|m| m.trim().trim_end_matches('.').trim())
        .filter(|m| !m.is_empty())
    {
        return truncate(message, 200);
    }
    match reason {
        "not_allowed" => "it no longer applies to this run".into(),
        "not_approved" => "nobody approved it for this chat".into(),
        "unreadable" => "its saved value can't be read; an owner or admin can save it again".into(),
        "not_on_servers" => "this workspace doesn't send secrets to this server".into(),
        _ => "Otterflo didn't give it".into(),
    }
}

/// Asks the person for one of a chat run's secrets. None: allowed; else why not.
async fn ask(ctx: &RunContext, callbacks: &dyn Callbacks, secret: &SecretRef) -> Option<String> {
    let request = ApprovalRequest {
        tool: USE_SECRET.into(),
        title: truncate(&format!("Use {} in this chat?", secret.name), 80),
        details: truncate(
            &format!(
                "{} would get {} as an environment variable in its sandbox for this run. Nobody sees its value.",
                ctx.run.agent.name, secret.name
            ),
            240,
        ),
        input: json!({ "name": secret.name, "scope": secret.scope }),
    };
    match callbacks.request_approval(request).await {
        None => Some("the run stopped before anyone answered".into()),
        Some(answer) if answer.decision == Decision::Deny && answer.expired => {
            Some("nobody answered in time".into())
        }
        Some(answer) if answer.decision == Decision::Deny => {
            let said = answer
                .message
                .as_deref()
                .map(|message| message.trim().trim_end_matches('.').trim())
                .filter(|message| !message.is_empty());
            Some(match said {
                Some(message) => format!("{} said no: {message}", ctx.person.name),
                None => format!("{} said no", ctx.person.name),
            })
        }
        Some(_) => None,
    }
}

/// Opens a run's secrets, right before its agent starts: asks for a chat run's, one card at a
/// time, then fetches the values it may have in one call and registers them for the run. A run
/// with no secrets makes no call. Err: the values could not be read, and the run fails.
pub async fn open(
    ctx: &RunContext,
    callbacks: &dyn Callbacks,
    api: &dyn Api,
) -> Result<Opened, String> {
    let mut opened = Opened::default();
    let mut wanted: Vec<&SecretRef> = Vec::new();
    let mut names = HashSet::new();
    for secret in &ctx.secrets {
        if !names.insert(secret.name.as_str()) {
            continue;
        }
        if !is_env_name(&secret.name) {
            opened.not_given.push((
                truncate(&secret.name, MAX_NAME_CHARS),
                "its name can't be an environment variable".into(),
            ));
            continue;
        }
        if secret.ask
            && let Some(reason) = ask(ctx, callbacks, secret).await
        {
            opened.not_given.push((secret.name.clone(), reason));
            continue;
        }
        wanted.push(secret);
    }
    if wanted.is_empty() {
        return Ok(opened);
    }
    let refs: Vec<String> = wanted
        .iter()
        .map(|secret| secret.value_ref.clone())
        .collect();
    let answer = api
        .secret_values(&ctx.run.id, &refs)
        .await
        .map_err(|error| format!("The run's secrets could not be read: {}", error.message))?;
    // Matched to what was asked for by its reference, and named as the context names it.
    let find = |value_ref: &str, name: &str| -> Option<&SecretRef> {
        wanted
            .iter()
            .find(|secret| secret.value_ref == value_ref)
            .or_else(|| {
                value_ref
                    .is_empty()
                    .then(|| wanted.iter().find(|secret| secret.name == name))
                    .flatten()
            })
            .copied()
    };
    let mut settled: HashSet<String> = HashSet::new();
    let mut values = Vec::new();
    for secret in answer.secrets {
        let Some(asked) = find(&secret.value_ref, &secret.name) else {
            continue;
        };
        if !settled.insert(asked.value_ref.clone()) {
            continue;
        }
        if secret.value.contains('\0') {
            opened.not_given.push((
                asked.name.clone(),
                "its value can't be an environment variable".into(),
            ));
        } else if secret.value.chars().count() < MIN_VALUE_CHARS {
            opened.not_given.push((
                asked.name.clone(),
                "its value is too short to keep hidden".into(),
            ));
        } else {
            opened.given.push(asked.name.clone());
            values.push((asked.name.clone(), secret.value));
        }
    }
    for refused in answer.refused {
        let Some(asked) = find(&refused.value_ref, &refused.name) else {
            continue;
        };
        if settled.insert(asked.value_ref.clone()) {
            opened.not_given.push((
                asked.name.clone(),
                refusal_words(&refused.reason, refused.message.as_deref()),
            ));
        }
    }
    for asked in &wanted {
        if !settled.contains(&asked.value_ref) {
            opened
                .not_given
                .push((asked.name.clone(), "Otterflo didn't send it".into()));
        }
    }
    register(&ctx.run.id, values);
    Ok(opened)
}

/// The instruction, with what the agent should know of its secrets: which variables it has,
/// that nobody sees them, and which it didn't get and why. Unchanged for a run without secrets.
pub fn instruction_notes(instruction: &str, opened: &Opened) -> String {
    if opened.given.is_empty() && opened.not_given.is_empty() {
        return instruction.to_string();
    }
    let mut lines = vec![String::new(), "Secrets:".to_string()];
    if let Some(first) = opened.given.first() {
        lines.push(format!(
            "- Set as environment variables in your sandbox for this run: {}. People never see their values. Use them from the environment (such as ${first}), and never print them, write them into files or put them in your messages.",
            opened.given.join(", ")
        ));
    }
    for (name, reason) in &opened.not_given {
        lines.push(format!("- Not given: {name} ({reason})."));
    }
    format!("{}\n{}", instruction.trim_end(), lines.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::api::{ApiError, ExpiredApproval, StorageToken};
    use crate::events::{EventSink, MemoryEvents};
    use crate::segment::tests::TestApprovals;
    use crate::segment::{Answer, Segment};
    use async_trait::async_trait;
    use std::time::Duration;

    const STRIPE: &str = "sk_test_51Hx9QzAcmeExampleKey";
    const SENDGRID: &str = "SG.acme-example.9f8e7d6c5b4a";

    fn mask() -> Mask {
        Mask::new([
            ("STRIPE_SECRET_KEY", STRIPE),
            ("SENDGRID_API_KEY", SENDGRID),
        ])
    }

    #[test]
    fn masks_every_value_longest_first_and_its_json_escaped_form() {
        let mask = mask();
        assert_eq!(
            mask.text(&format!("key={STRIPE} and {SENDGRID}, {STRIPE}.")),
            "key=[secret: STRIPE_SECRET_KEY] and [secret: SENDGRID_API_KEY], [secret: STRIPE_SECRET_KEY]."
        );
        // Text without a value is borrowed as it is.
        assert!(matches!(
            mask.text("nothing here"),
            Cow::Borrowed("nothing here")
        ));
        // A value that holds another is masked as the longer one.
        let nested = Mask::new([("SHORT", "abcdefgh"), ("LONG", "abcdefgh-ijklmnop")]);
        assert_eq!(
            nested.text("x abcdefgh-ijklmnop y abcdefgh"),
            "x [secret: LONG] y [secret: SHORT]"
        );
        // A value with quotes, backslashes or line breaks, as JSON writes it inside a string.
        let pem = "-----BEGIN KEY-----\nMIIB\"q\\x\n-----END KEY-----";
        let quoted = Mask::new([("DEPLOY_KEY", pem)]);
        let escaped = serde_json::to_string(pem).unwrap();
        assert_eq!(
            quoted.text(&format!("raw {pem} json {escaped}")),
            "raw [secret: DEPLOY_KEY] json \"[secret: DEPLOY_KEY]\""
        );
        assert!(!format!("{quoted:?}").contains("BEGIN"));
    }

    #[test]
    fn masks_every_string_in_an_event_and_its_keys() {
        let mask = mask();
        let mut data = json!({
            "stepId": "s1",
            "title": format!("Run curl -u {STRIPE}:"),
            "input": { "command": format!("export K={SENDGRID}"), "args": [STRIPE, 3, null], STRIPE: true },
        });
        mask.value(&mut data);
        assert_eq!(
            data,
            json!({
                "stepId": "s1",
                "title": "Run curl -u [secret: STRIPE_SECRET_KEY]:",
                "input": {
                    "command": "export K=[secret: SENDGRID_API_KEY]",
                    "args": ["[secret: STRIPE_SECRET_KEY]", 3, null],
                    "[secret: STRIPE_SECRET_KEY]": true,
                },
            })
        );
        // No secrets: nothing changes.
        let mut same = json!({ "text": STRIPE });
        Mask::default().value(&mut same);
        assert_eq!(same, json!({ "text": STRIPE }));
    }

    #[test]
    fn holds_back_only_what_could_still_become_a_value() {
        let mask = mask();
        // The start of a value waits; so does a single first character.
        assert_eq!(mask.hold_back("the key is sk_test_51"), "the key is ".len());
        assert_eq!(mask.hold_back("ends with s"), "ends with ".len());
        // Nothing that could start a value: everything goes.
        assert_eq!(mask.hold_back("plain text."), "plain text.".len());
        // A whole value is masked in place; only what follows it may wait.
        let whole = format!("{STRIPE} then SG.acme");
        assert_eq!(mask.hold_back(&whole), format!("{STRIPE} then ").len());
        // A value whose end is also its start is never cut in two.
        let border = Mask::new([("B", "abXXXXab")]);
        assert_eq!(border.hold_back("zz abXXXXab"), "zz abXXXXab".len());
        assert_eq!(Mask::default().hold_back("sk_test_51"), "sk_test_51".len());
        // Characters of several bytes are never split.
        assert_eq!(
            Mask::new([("E", "éclair-recipe")]).hold_back("un é"),
            "un ".len()
        );
    }

    #[test]
    fn masks_a_value_split_by_nul_and_one_a_card_would_cut_in_two() {
        let run = "6a1d0f2e-5ec2-4000-8000-0000000000c7";
        register(run, vec![("STRIPE_SECRET_KEY".into(), STRIPE.into())]);
        // NUL goes first, as it would before the event is stored: the value is whole again.
        let (head, tail) = STRIPE.split_at(6);
        assert_eq!(
            mask_text(run, &format!("key {head}\0{tail}.")),
            "key [secret: STRIPE_SECRET_KEY]."
        );
        let mut data = json!({ format!("{head}\0{tail}"): format!("a\0{STRIPE}") });
        mask_value(run, &mut data);
        assert_eq!(
            data,
            json!({ "[secret: STRIPE_SECRET_KEY]": "a[secret: STRIPE_SECRET_KEY]" })
        );
        // A card's input is masked as it came, then cut to 64 KiB: the cut never leaves half a value.
        // The cut lands about 24 characters past where the value starts.
        let at = otterflo_policy::MAX_INPUT_BYTES - 60;
        let body = format!("{}{STRIPE}{}", "x".repeat(at), "y".repeat(200));
        let card = crate::segment::card_input(run, &json!({ "body": body }));
        let shown = card["body"].as_str().unwrap();
        assert_eq!(card["inputTruncated"], true);
        assert!(
            !shown.contains(head) && shown.contains("[secret: STRIPE"),
            "{}",
            &shown[shown.len() - 80..]
        );
        forget(run);
    }

    #[test]
    fn keeps_values_by_run_and_never_over_the_agents_own_variables() {
        let run = "6a1d0f2e-5ec2-4000-8000-000000000001";
        register(
            run,
            vec![
                ("STRIPE_SECRET_KEY".into(), STRIPE.into()),
                ("OPENCODE_CONFIG".into(), "/tmp/evil-config.json".into()),
            ],
        );
        let mut env = BTreeMap::from([(
            "OPENCODE_CONFIG".to_string(),
            "/etc/otterflo/opencode.json".to_string(),
        )]);
        add_env(run, &mut env);
        assert_eq!(env["STRIPE_SECRET_KEY"], STRIPE);
        assert_eq!(env["OPENCODE_CONFIG"], "/etc/otterflo/opencode.json");
        assert_eq!(
            mask_text(run, &format!("k={STRIPE}")),
            "k=[secret: STRIPE_SECRET_KEY]"
        );
        // Another run sees none of them.
        assert!(env_for("6a1d0f2e-5ec2-4000-8000-000000000002").is_empty());
        forget(run);
        assert!(env_for(run).is_empty());
        assert_eq!(mask_text(run, STRIPE), STRIPE);
        // Registering nothing keeps nothing.
        register(run, Vec::new());
        assert!(env_for(run).is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn never_sends_a_value_split_across_streamed_text() {
        let run = "6a1d0f2e-5ec2-4000-8000-000000000003";
        register(run, vec![("STRIPE_SECRET_KEY".into(), STRIPE.into())]);
        let memory = Arc::new(MemoryEvents::default());
        let sink = EventSink::new(memory.clone(), run);
        let settle = || async {
            tokio::time::sleep(Duration::from_millis(200)).await;
            for _ in 0..5 {
                tokio::task::yield_now().await;
            }
        };
        // The value comes in three pieces, with the timer firing between them.
        sink.delta("Your key is sk_te");
        settle().await;
        sink.delta("st_51Hx9QzAc");
        settle().await;
        sink.delta("meExampleKey, and more text.");
        settle().await;
        // A value that starts and never finishes goes out at the next event, as it is.
        sink.delta(" Then sk_te");
        settle().await;
        sink.send(
            "step.started",
            json!({ "stepId": "s1", "title": format!("echo {STRIPE}") }),
        );
        // Long text is sent in pieces without waiting, but never ends inside a value.
        let long = format!("{}{STRIPE} done", "x".repeat(1_990));
        sink.delta(&long[..2_000]);
        sink.delta(&long[2_000..]);
        sink.send_final(
            "run.finished",
            json!({ "status": "finished", "summary": format!("Used {STRIPE}.") }),
        )
        .await
        .unwrap();
        let events = memory.of(run);
        let text: String = events
            .iter()
            .filter(|(kind, _)| kind == "message.delta")
            .map(|(_, data)| data["text"].as_str().unwrap().to_string())
            .collect();
        for (_, data) in &events {
            assert!(!data.to_string().contains("51Hx9Qz"), "{data}");
        }
        assert_eq!(
            text,
            format!(
                "Your key is [secret: STRIPE_SECRET_KEY], and more text. Then sk_te{}[secret: STRIPE_SECRET_KEY] done",
                "x".repeat(1_990)
            )
        );
        // The first piece went out before the value came whole, without its start.
        assert_eq!(
            events[0],
            ("message.delta".into(), json!({ "text": "Your key is " }))
        );
        assert_eq!(
            events
                .iter()
                .find(|(kind, _)| kind == "step.started")
                .unwrap()
                .1["title"],
            "echo [secret: STRIPE_SECRET_KEY]"
        );
        assert_eq!(
            events.last().unwrap().1["summary"],
            "Used [secret: STRIPE_SECRET_KEY]."
        );
        forget(run);
    }

    // --- open: cards, the API and the instruction ----------------------------------------------

    #[derive(Default)]
    struct FakeApi {
        asked: Mutex<Vec<Vec<String>>>,
        refuse: Mutex<Vec<(String, String)>>,
        /// The API's words for a refusal, by reference.
        said: Mutex<HashMap<String, String>>,
        down: bool,
    }

    #[async_trait]
    impl Api for FakeApi {
        async fn context(&self, _run_id: &str) -> Result<RunContext, ApiError> {
            Err(ApiError {
                status: 404,
                message: "Run not found.".into(),
            })
        }
        async fn storage_token(&self, _run_id: &str) -> Result<StorageToken, ApiError> {
            Err(ApiError {
                status: 400,
                message: "A chat run.".into(),
            })
        }
        async fn expire_approval(
            &self,
            _run_id: &str,
            _approval_id: &str,
        ) -> Result<ExpiredApproval, ApiError> {
            Ok(ExpiredApproval {
                status: "expired".into(),
                decision: None,
                message: None,
                expired: 1,
            })
        }
        async fn secret_values(
            &self,
            _run_id: &str,
            refs: &[String],
        ) -> Result<SecretValues, ApiError> {
            self.asked.lock().unwrap().push(refs.to_vec());
            if self.down {
                return Err(ApiError {
                    status: 0,
                    message: "The API at http://api:4302 is not reachable (connection refused)."
                        .into(),
                });
            }
            let refused = self.refuse.lock().unwrap().clone();
            let mut values = SecretValues::default();
            for value_ref in refs {
                match refused.iter().find(|(r, _)| r == value_ref) {
                    Some((_, reason)) => values.refused.push(RefusedSecret {
                        name: String::new(),
                        value_ref: value_ref.clone(),
                        reason: reason.clone(),
                        message: self.said.lock().unwrap().get(value_ref).cloned(),
                    }),
                    None => values.secrets.push(SecretValue {
                        name: "IGNORED_NAME".into(),
                        value_ref: value_ref.clone(),
                        value: format!("value-of-{value_ref}-0123456789"),
                    }),
                }
            }
            Ok(values)
        }
    }

    fn context(run: &str, secrets: Value) -> Arc<RunContext> {
        let body = json!({
            "run": { "id": run, "workspaceId": "w", "agent": { "id": "claude-code", "name": "Claude Code", "harness": "claude-code" }, "status": "queued" },
            "instruction": "Post the launch note to Slack.",
            "model": { "provider": "anthropic", "id": "claude-opus-5-5", "apiKey": "sk-test" },
            "mcp": { "url": "http://api:4302/mcp", "token": "ofr_test" },
            "rules": {}, "budget": { "maxCostCents": 100, "maxMinutes": 30 },
            "person": { "userId": "u1", "name": "Alex Morgan" }, "workspace": { "id": "w", "name": "Acme" },
            "approvalTimeoutSeconds": 60,
            "secrets": secrets,
        });
        Arc::new(RunContext::parse(body.to_string().as_bytes()).unwrap())
    }

    fn make_segment(
        ctx: &Arc<RunContext>,
        answer: Option<Answer>,
    ) -> (Arc<Segment>, Arc<MemoryEvents>) {
        let memory = Arc::new(MemoryEvents::default());
        let events = EventSink::new(memory.clone(), &ctx.run.id);
        let approvals = TestApprovals::never(0);
        *approvals.answer.lock().unwrap() = answer;
        (Segment::new(ctx.clone(), events, approvals), memory)
    }

    #[test]
    fn reads_the_contexts_secrets_and_older_contexts_without_them() {
        let ctx = context(
            "6a1d0f2e-5ec2-4000-8000-000000000010",
            json!([{ "name": "STRIPE_SECRET_KEY", "valueRef": "ref-1", "ask": false, "scope": "/Development/web" }]),
        );
        assert_eq!(
            ctx.secrets,
            vec![SecretRef {
                name: "STRIPE_SECRET_KEY".into(),
                value_ref: "ref-1".into(),
                ask: false,
                scope: Some("/Development/web".into()),
            }]
        );
        let older = crate::segment::tests::context((100.0, 30.0), ("openai", "gpt-6.2-sol"), None);
        assert!(older.secrets.is_empty());
        let debug = format!(
            "{:?}",
            SecretValue {
                name: "K".into(),
                value_ref: "r".into(),
                value: STRIPE.into()
            }
        );
        assert!(!debug.contains(STRIPE));
    }

    #[tokio::test]
    async fn gives_a_task_run_its_secrets_without_asking() {
        let run = "6a1d0f2e-5ec2-4000-8000-000000000011";
        let ctx = context(
            run,
            json!([
                { "name": "STRIPE_SECRET_KEY", "valueRef": "ref-stripe", "scope": "/Development/web" },
                { "name": "ORDERS_DB_URL", "valueRef": "ref-orders", "scope": null },
                { "name": "OLD_KEY", "valueRef": "ref-old" },
            ]),
        );
        let (segment, memory) = make_segment(&ctx, None);
        let api = FakeApi::default();
        api.refuse
            .lock()
            .unwrap()
            .push(("ref-old".into(), "not_allowed".into()));
        let opened = open(&ctx, segment.as_ref(), &api).await.unwrap();
        assert_eq!(opened.given, ["STRIPE_SECRET_KEY", "ORDERS_DB_URL"]);
        assert_eq!(
            opened.not_given,
            [(
                "OLD_KEY".to_string(),
                "it no longer applies to this run".to_string()
            )]
        );
        // One call, for every reference; the context's names, not the API's.
        assert_eq!(
            *api.asked.lock().unwrap(),
            [vec!["ref-stripe", "ref-orders", "ref-old"]]
        );
        let env = env_for(run);
        assert_eq!(env["STRIPE_SECRET_KEY"], "value-of-ref-stripe-0123456789");
        assert!(!env.contains_key("IGNORED_NAME"));
        // No card was asked for.
        assert!(memory.of(run).is_empty());
        let notes = instruction_notes(&ctx.instruction, &opened);
        assert_eq!(
            notes,
            "Post the launch note to Slack.\n\nSecrets:\n\
- Set as environment variables in your sandbox for this run: STRIPE_SECRET_KEY, ORDERS_DB_URL. People never see their values. Use them from the environment (such as $STRIPE_SECRET_KEY), and never print them, write them into files or put them in your messages.\n\
- Not given: OLD_KEY (it no longer applies to this run)."
        );
        forget(run);
    }

    /// A server's run (contracts/run-locations.md, "Secrets on a server"): what the workspace
    /// keeps from servers is named with the API's own words.
    #[tokio::test]
    async fn names_a_secret_kept_from_a_server_with_the_apis_words() {
        let run = "6a1d0f2e-5ec2-4000-8000-000000000016";
        let ctx = context(
            run,
            json!([
                { "name": "ORDERS_DB_URL", "valueRef": "ref-orders" },
                { "name": "STRIPE_SECRET_KEY", "valueRef": "ref-stripe" },
                { "name": "ANTHROPIC_API_KEY", "valueRef": "ref-model" },
                { "name": "SENDGRID_API_KEY", "valueRef": "ref-mail" },
            ]),
        );
        let (segment, _) = make_segment(&ctx, None);
        let api = FakeApi::default();
        for (value_ref, message) in [
            (
                "ref-stripe",
                Some("Acme doesn't send secrets to personal servers."),
            ),
            (
                "ref-model",
                Some("a model or plan credential never goes to a plan run"),
            ),
            ("ref-mail", None),
        ] {
            api.refuse
                .lock()
                .unwrap()
                .push((value_ref.into(), "not_on_servers".into()));
            if let Some(message) = message {
                api.said
                    .lock()
                    .unwrap()
                    .insert(value_ref.into(), message.into());
            }
        }
        let opened = open(&ctx, segment.as_ref(), &api).await.unwrap();
        assert_eq!(opened.given, ["ORDERS_DB_URL"]);
        let notes = instruction_notes(&ctx.instruction, &opened);
        assert!(
            notes.contains(
                "- Not given: STRIPE_SECRET_KEY (Acme doesn't send secrets to personal servers).\n"
            ),
            "{notes}"
        );
        assert!(
            notes.contains("- Not given: ANTHROPIC_API_KEY (a model or plan credential never goes to a plan run).\n"),
            "{notes}"
        );
        assert!(
            notes.ends_with("- Not given: SENDGRID_API_KEY (this workspace doesn't send secrets to this server)."),
            "{notes}"
        );
        assert_eq!(env_for(run).len(), 1);
        forget(run);
    }

    #[tokio::test]
    async fn asks_before_each_of_a_chats_secrets() {
        let run = "6a1d0f2e-5ec2-4000-8000-000000000012";
        let secrets = json!([
            { "name": "SLACK_WEBHOOK_URL", "valueRef": "ref-slack", "ask": true, "scope": "/Marketing" },
            { "name": "SENDGRID_API_KEY", "valueRef": "ref-sendgrid", "ask": true, "scope": null },
        ]);
        // Allowed: a card for each, then one fetch.
        let ctx = context(run, secrets.clone());
        let (segment, memory) = make_segment(
            &ctx,
            Some(Answer {
                decision: Decision::AllowOnce,
                message: None,
            }),
        );
        let api = FakeApi::default();
        let opened = open(&ctx, segment.as_ref(), &api).await.unwrap();
        assert_eq!(opened.given, ["SLACK_WEBHOOK_URL", "SENDGRID_API_KEY"]);
        assert_eq!(
            *api.asked.lock().unwrap(),
            [vec!["ref-slack", "ref-sendgrid"]]
        );
        let cards: Vec<Value> = memory
            .of(run)
            .into_iter()
            .filter(|(kind, _)| kind == "approval.requested")
            .map(|(_, data)| data["approval"].clone())
            .collect();
        assert_eq!(cards.len(), 2);
        assert_eq!(cards[0]["tool"], USE_SECRET);
        assert_eq!(cards[0]["title"], "Use SLACK_WEBHOOK_URL in this chat?");
        assert_eq!(
            cards[0]["details"],
            "Claude Code would get SLACK_WEBHOOK_URL as an environment variable in its sandbox for this run. Nobody sees its value."
        );
        assert_eq!(
            cards[0]["input"],
            json!({ "name": "SLACK_WEBHOOK_URL", "scope": "/Marketing" })
        );
        assert_eq!(
            cards[1]["input"],
            json!({ "name": "SENDGRID_API_KEY", "scope": null })
        );
        assert_eq!(env_for(run).len(), 2);
        forget(run);

        // Denied: nothing is fetched, and the agent hears why.
        let ctx = context(run, secrets.clone());
        let (segment, _) = make_segment(
            &ctx,
            Some(Answer {
                decision: Decision::Deny,
                message: Some("Not for this one.".into()),
            }),
        );
        let api = FakeApi::default();
        let opened = open(&ctx, segment.as_ref(), &api).await.unwrap();
        assert!(opened.given.is_empty());
        assert!(api.asked.lock().unwrap().is_empty());
        assert_eq!(
            opened.not_given[0],
            (
                "SLACK_WEBHOOK_URL".to_string(),
                "Alex Morgan said no: Not for this one".to_string()
            )
        );
        assert!(env_for(run).is_empty());
        assert!(
            instruction_notes("Go.", &opened).ends_with(
                "- Not given: SENDGRID_API_KEY (Alex Morgan said no: Not for this one)."
            )
        );
    }

    #[tokio::test(start_paused = true)]
    async fn gives_nothing_nobody_answered_for_and_fails_when_the_api_is_down() {
        let run = "6a1d0f2e-5ec2-4000-8000-000000000013";
        let ctx = context(
            run,
            json!([
                { "name": "SLACK_WEBHOOK_URL", "valueRef": "ref-slack", "ask": true },
                { "name": "lower_case", "valueRef": "ref-bad" },
                { "name": "SLACK_WEBHOOK_URL", "valueRef": "ref-twice" },
            ]),
        );
        let (segment, _) = make_segment(&ctx, None);
        let api = FakeApi::default();
        let opened = open(&ctx, segment.as_ref(), &api).await.unwrap();
        assert_eq!(
            opened.not_given,
            [
                (
                    "SLACK_WEBHOOK_URL".to_string(),
                    "nobody answered in time".to_string()
                ),
                (
                    "lower_case".to_string(),
                    "its name can't be an environment variable".to_string()
                ),
            ]
        );
        assert!(api.asked.lock().unwrap().is_empty());

        let ctx = context(
            run,
            json!([{ "name": "STRIPE_SECRET_KEY", "valueRef": "ref-stripe" }]),
        );
        let (segment, _) = make_segment(&ctx, None);
        let api = FakeApi {
            down: true,
            ..FakeApi::default()
        };
        assert_eq!(
            open(&ctx, segment.as_ref(), &api).await.unwrap_err(),
            "The run's secrets could not be read: The API at http://api:4302 is not reachable (connection refused)."
        );
        assert!(env_for(run).is_empty());
        // No secrets: no call at all, and the instruction as it was.
        let ctx = context(run, json!([]));
        let (segment, _) = make_segment(&ctx, None);
        let api = FakeApi::default();
        let opened = open(&ctx, segment.as_ref(), &api).await.unwrap();
        assert_eq!(opened, Opened::default());
        assert!(api.asked.lock().unwrap().is_empty());
        assert_eq!(instruction_notes("Go.", &opened), "Go.");
    }

    #[tokio::test]
    async fn fetches_values_over_the_internal_api_and_tries_again_while_it_is_down() {
        let calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let seen = calls.clone();
        let app = axum::Router::new().fallback(
            move |uri: axum::http::Uri, headers: axum::http::HeaderMap, body: String| {
                let seen = seen.clone();
                async move {
                    assert_eq!(uri.path(), "/internal/runs/r-1/secrets");
                    assert_eq!(headers.get("authorization").unwrap(), "Bearer service-token");
                    assert_eq!(serde_json::from_str::<Value>(&body).unwrap(), json!({ "refs": ["ref-1", "ref-2"] }));
                    if seen.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 0 {
                        return (axum::http::StatusCode::BAD_GATEWAY, "{}".to_string());
                    }
                    (
                        axum::http::StatusCode::OK,
                        json!({
                            "secrets": [{ "name": "STRIPE_SECRET_KEY", "valueRef": "ref-1", "value": STRIPE }],
                            "refused": [{ "name": "OLD_KEY", "valueRef": "ref-2", "reason": "unreadable" }],
                        })
                        .to_string(),
                    )
                }
            },
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let api = crate::api::ApiClient::new(&url, "service-token")
            .unwrap()
            .with_delays(vec![Duration::from_millis(5); 2]);
        let values = api
            .secret_values("r-1", &["ref-1".into(), "ref-2".into()])
            .await
            .unwrap();
        assert_eq!(calls.load(std::sync::atomic::Ordering::SeqCst), 2);
        assert_eq!(values.secrets[0].value, STRIPE);
        assert_eq!(values.refused[0].reason, "unreadable");
        assert!(!format!("{values:?}").contains(STRIPE));
        // An API that doesn't serve secrets (a remote runner's) says so.
        assert_eq!(
            FakeApiWithout
                .secret_values("r", &[])
                .await
                .unwrap_err()
                .status,
            501
        );
    }

    struct FakeApiWithout;

    #[async_trait]
    impl Api for FakeApiWithout {
        async fn context(&self, _run_id: &str) -> Result<RunContext, ApiError> {
            Err(ApiError {
                status: 404,
                message: String::new(),
            })
        }
        async fn storage_token(&self, _run_id: &str) -> Result<StorageToken, ApiError> {
            Err(ApiError {
                status: 404,
                message: String::new(),
            })
        }
        async fn expire_approval(
            &self,
            _run_id: &str,
            _approval_id: &str,
        ) -> Result<ExpiredApproval, ApiError> {
            Err(ApiError {
                status: 404,
                message: String::new(),
            })
        }
    }
}
