//! Messages people send to a run while its agent works (contracts/agent-runs.md, "Messages while a
//! run works"). The API sends each as a `message` control (and a woken or late-claimed run finds the
//! ones still waiting in its context's `messages`); its sender may take one back first
//! (`drop_message`). The run's segment keeps them here, in the order they came, for its harness:
//!
//! - an ACP agent that advertised `agentCapabilities._meta.otterflo.steer` is asked to take each at
//!   once, while a prompt runs, with the `_otterflo/steer` request. One it doesn't take (`taken:
//!   false`, an error, or no answer in time) comes back here, in its place;
//! - any other agent (and one that steers, between its prompts) gets the waiting ones as its next
//!   `session/prompt` when the current one ends: a follow-up, never an interrupt.
//!
//! Not the swarm `steer` control, which ends a helper's turn (`turns.rs`).

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use tokio::sync::Notify;

/// How a message goes to the agent: `steer` after its current step, `follow_up` after its current work.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Delivery {
    Steer,
    FollowUp,
}

impl Delivery {
    pub fn parse(value: &str) -> Option<Delivery> {
        match value {
            "steer" => Some(Delivery::Steer),
            "follow_up" => Some(Delivery::FollowUp),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Delivery::Steer => "steer",
            Delivery::FollowUp => "follow_up",
        }
    }
}

/// How the agent got a message, for `message.delivered`'s `via`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Via {
    /// The ACP `_otterflo/steer` request, which the agent answered `taken: true` while a prompt ran.
    Steer,
    /// Its next `session/prompt`.
    Prompt,
}

impl Via {
    pub fn as_str(self) -> &'static str {
        match self {
            Via::Steer => "steer",
            Via::Prompt => "prompt",
        }
    }
}

/// A message for the run, as the `message` control and the context's `messages` carry it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunMessage {
    pub message_id: String,
    /// Its words, with a line naming its attached files.
    pub text: String,
    /// Who sent it.
    #[serde(default)]
    pub name: String,
    pub delivery: Delivery,
}

#[derive(Default)]
struct State {
    waiting: Vec<RunMessage>,
    /// Every id put or dropped: a message comes once, from its control or the context.
    seen: HashSet<String>,
    /// Ids their senders took back: one out with the agent doesn't come back after it.
    removed: HashSet<String>,
    /// The order the messages came in, by id, so one that comes back takes its place.
    order: HashMap<String, u64>,
    next: u64,
}

/// A run's messages its agent doesn't have yet.
#[derive(Default)]
pub struct Inbox {
    state: Mutex<State>,
    /// One waiter, the run's prompt loop: a put while it isn't waiting leaves a permit.
    changed: Notify,
}

/// The longest a message's text may be, in characters: what the API takes for a chat message.
const TEXT_CHARS: usize = 100_000;

impl Inbox {
    /// A message for the agent. False: it came already (the context and its control both carry
    /// it), or its sender took it back first.
    pub fn put(&self, message: RunMessage) -> bool {
        let text: String = message.text.chars().take(TEXT_CHARS).collect();
        if text.trim().is_empty() {
            return false;
        }
        {
            let mut state = self.state.lock().unwrap();
            if !state.seen.insert(message.message_id.clone()) {
                return false;
            }
            let at = state.next;
            state.next += 1;
            state.order.insert(message.message_id.clone(), at);
            state.waiting.push(RunMessage { text, ..message });
        }
        self.changed.notify_one();
        true
    }

    /// A message taken out for an agent that steers, which didn't take it: it waits again, in the
    /// place it came in, for the agent's next prompt. It wakes nobody, so a prompt that is ending
    /// isn't asked again. False: its sender took it back meanwhile.
    pub fn put_back(&self, message: RunMessage) -> bool {
        let mut state = self.state.lock().unwrap();
        if state.removed.contains(&message.message_id) {
            return false;
        }
        let order = |state: &State, id: &str| state.order.get(id).copied().unwrap_or(u64::MAX);
        let at = order(&state, &message.message_id);
        let place = state
            .waiting
            .iter()
            .position(|waiting| order(&state, &waiting.message_id) > at)
            .unwrap_or(state.waiting.len());
        state.waiting.insert(place, message);
        true
    }

    /// Its sender took a message back: true when the agent didn't have it yet. A control that comes
    /// after its removal is dropped too, and so is one out with the agent that it doesn't take.
    pub fn remove(&self, message_id: &str) -> bool {
        let mut state = self.state.lock().unwrap();
        state.seen.insert(message_id.to_string());
        state.removed.insert(message_id.to_string());
        let before = state.waiting.len();
        state
            .waiting
            .retain(|message| message.message_id != message_id);
        state.waiting.len() != before
    }

    /// Takes every waiting message, oldest first.
    pub fn take(&self) -> Vec<RunMessage> {
        std::mem::take(&mut self.state.lock().unwrap().waiting)
    }

    pub fn is_empty(&self) -> bool {
        self.state.lock().unwrap().waiting.is_empty()
    }

    /// Resolves once a message came since the last time it resolved (maybe one taken already).
    pub async fn changed(&self) {
        self.changed.notified().await;
    }
}

/// The prompt that gives an agent the messages that waited: each one's words, a blank line apart,
/// with its sender's name before it when someone other than the run's person sent it.
pub fn prompt_text(messages: &[RunMessage], person: &str) -> String {
    messages
        .iter()
        .map(|message| {
            let name = message.name.trim();
            if name.is_empty() || name == person.trim() {
                message.text.trim().to_string()
            } else {
                format!("{name}: {}", message.text.trim())
            }
        })
        .collect::<Vec<_>>()
        .join("\n\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn message(id: &str, text: &str, delivery: Delivery) -> RunMessage {
        RunMessage {
            message_id: id.into(),
            text: text.into(),
            name: "Alex Morgan".into(),
            delivery,
        }
    }

    #[test]
    fn keeps_each_message_once_in_order_and_drops_one_taken_back() {
        let inbox = Inbox::default();
        assert!(inbox.put(message("m1", "Use the blue logo.", Delivery::Steer)));
        assert!(inbox.put(message("m2", "Then the footer.", Delivery::FollowUp)));
        // The context and the control both carry a message sent before the runner held the run.
        assert!(!inbox.put(message("m1", "Use the blue logo.", Delivery::Steer)));
        assert!(!inbox.put(message("m3", "   ", Delivery::Steer)));
        assert!(inbox.remove("m2"));
        assert!(!inbox.remove("m2"));
        // A removal that came before its control: the control is dropped.
        assert!(!inbox.remove("m4"));
        assert!(!inbox.put(message("m4", "Never mind.", Delivery::FollowUp)));
        let taken = inbox.take();
        assert_eq!(
            taken
                .iter()
                .map(|m| m.message_id.as_str())
                .collect::<Vec<_>>(),
            ["m1"]
        );
        assert!(inbox.is_empty());
        assert!(inbox.take().is_empty());
    }

    #[test]
    fn puts_a_message_the_agent_didnt_take_back_in_its_place_unless_it_was_taken_back() {
        let inbox = Inbox::default();
        for id in ["m1", "m2", "m3"] {
            inbox.put(message(id, "Words.", Delivery::Steer));
        }
        let out = inbox.take();
        inbox.put(message("m4", "Later.", Delivery::FollowUp));
        // Answers come in any order; each goes back where it came in.
        assert!(inbox.put_back(out[2].clone()));
        assert!(inbox.put_back(out[0].clone()));
        // Its sender took m2 back while the agent was asked: it stays gone.
        assert!(!inbox.remove("m2"));
        assert!(!inbox.put_back(out[1].clone()));
        assert_eq!(
            inbox
                .take()
                .iter()
                .map(|m| m.message_id.as_str())
                .collect::<Vec<_>>(),
            ["m1", "m3", "m4"]
        );
    }

    #[tokio::test]
    async fn wakes_its_waiter_even_for_a_message_that_came_before_it_waited() {
        let inbox = Inbox::default();
        inbox.put(message("m1", "Hi", Delivery::Steer));
        tokio::time::timeout(Duration::from_secs(1), inbox.changed())
            .await
            .expect("a permit was left");
        // Nothing since: it waits.
        assert!(
            tokio::time::timeout(Duration::from_millis(50), inbox.changed())
                .await
                .is_err()
        );
    }

    #[test]
    fn reads_the_controls_wire_shape_and_writes_a_prompt_with_others_names() {
        let read: RunMessage = serde_json::from_value(serde_json::json!({
            "messageId": "m1", "text": "Check the prices.", "name": "Sam Taylor", "delivery": "follow_up"
        }))
        .unwrap();
        assert_eq!(read.delivery, Delivery::FollowUp);
        assert_eq!(Delivery::parse("steer"), Some(Delivery::Steer));
        assert_eq!(Delivery::parse("interrupt"), None);
        assert_eq!(Delivery::FollowUp.as_str(), "follow_up");
        assert_eq!(Via::Prompt.as_str(), "prompt");
        let mine = message("m2", " Use the blue logo. ", Delivery::Steer);
        assert_eq!(
            prompt_text(&[mine, read], "Alex Morgan"),
            "Use the blue logo.\n\nSam Taylor: Check the prices."
        );
    }
}
