//! Awareness in a room (contracts/live.md, "Awareness"): carets, selections, pointers and scroll
//! positions in the y-protocols awareness format.
//!
//! The server never reads what an entry says, only whose it is: an entry's `user.userId` must be
//! its session's person, its `session` (when it names one) the session itself, and a session may
//! only update the client ids it introduced, at most [`CLIENTS_PER_SESSION`] of them, with states
//! of at most [`STATE_BYTES`]. Entries go for everyone when their session leaves or drops. Clocks
//! follow y-protocols: an entry replaces one with a lower clock, and a `null` state with the same
//! clock removes it.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Deserialize;
use yrs::ClientID;
use yrs::sync::AwarenessUpdate;
use yrs::sync::awareness::AwarenessUpdateEntry;

/// A removed state.
const NULL: &str = "null";

/// Clients renew their entries every 15 seconds and drop others' after 30 without one; entries
/// older than this aren't sent to a session that joins.
pub const STALE_AFTER: Duration = Duration::from_secs(30);

/// Client ids one session may introduce in a room (a tab has one per room; a few for reloads).
pub const CLIENTS_PER_SESSION: usize = 4;

/// The largest state an entry may carry, as JSON.
pub const STATE_BYTES: usize = 16 * 1024;

struct Entry {
    clock: u32,
    /// `None` once removed.
    state: Option<Arc<str>>,
    /// The session that introduced the client id.
    owner: Arc<str>,
    at: Instant,
}

/// The entries of one room.
#[derive(Default)]
pub struct Awareness {
    entries: HashMap<ClientID, Entry>,
}

impl Awareness {
    /// Applies what a session sent and returns the entries to pass on to the others, if any.
    /// Entries for another session's client ids, entries naming another person, and entries no
    /// newer than what the room has are dropped.
    pub fn apply(
        &mut self,
        session: &Arc<str>,
        user_id: &str,
        update: AwarenessUpdate,
        now: Instant,
    ) -> Option<AwarenessUpdate> {
        let mut accepted = HashMap::new();
        for (client, entry) in update.clients {
            let removal = entry.json.as_ref() == NULL;
            if !removal && (entry.json.len() > STATE_BYTES || !names(&entry.json, user_id, session))
            {
                continue;
            }
            let take = match self.entries.get(&client) {
                Some(current) if current.owner != *session => false,
                Some(current) => {
                    current.clock < entry.clock
                        || (removal && current.clock == entry.clock && current.state.is_some())
                }
                // A removal of something the room never had: nothing to pass on. A new client
                // id only while the session has fewer than it may.
                None => !removal && self.owned_by(session) < CLIENTS_PER_SESSION,
            };
            if !take {
                continue;
            }
            self.entries.insert(
                client,
                Entry {
                    clock: entry.clock,
                    state: (!removal).then(|| entry.json.clone()),
                    owner: session.clone(),
                    at: now,
                },
            );
            accepted.insert(client, entry);
        }
        (!accepted.is_empty()).then_some(AwarenessUpdate { clients: accepted })
    }

    /// Every current entry, for a session that just joined. Entries nobody renewed for
    /// [`STALE_AFTER`] are left out.
    pub fn current(&self, now: Instant) -> Option<AwarenessUpdate> {
        let clients: HashMap<_, _> = self
            .entries
            .iter()
            .filter(|(_, entry)| now.saturating_duration_since(entry.at) < STALE_AFTER)
            .filter_map(|(client, entry)| {
                let state = entry.state.clone()?;
                Some((
                    *client,
                    AwarenessUpdateEntry {
                        clock: entry.clock,
                        json: state,
                    },
                ))
            })
            .collect();
        (!clients.is_empty()).then_some(AwarenessUpdate { clients })
    }

    /// Forgets a session's entries. Returns their removal, for everyone still in the room.
    pub fn remove_session(&mut self, session: &str) -> Option<AwarenessUpdate> {
        let mut removed = HashMap::new();
        self.entries.retain(|client, entry| {
            if &*entry.owner != session {
                return true;
            }
            if entry.state.is_some() {
                removed.insert(
                    *client,
                    AwarenessUpdateEntry {
                        clock: entry.clock.wrapping_add(1),
                        json: Arc::from(NULL),
                    },
                );
            }
            false
        });
        (!removed.is_empty()).then_some(AwarenessUpdate { clients: removed })
    }

    pub fn clear(&mut self) {
        self.entries.clear();
    }

    fn owned_by(&self, session: &str) -> usize {
        self.entries
            .values()
            .filter(|entry| &*entry.owner == session)
            .count()
    }
}

/// Whether an entry's state is `user_id`'s (`{"user": {"userId": …}}`) and, when it names a
/// session (`"session": …`), that it's this one.
fn names(state: &str, user_id: &str, session: &str) -> bool {
    #[derive(Deserialize)]
    struct State {
        user: Option<User>,
        #[serde(default)]
        session: Option<serde_json::Value>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct User {
        user_id: Option<String>,
    }
    let Ok(state) = serde_json::from_str::<State>(state) else {
        return false;
    };
    let person = state
        .user
        .and_then(|user| user.user_id)
        .is_some_and(|id| id == user_id);
    let own_session = match &state.session {
        None | Some(serde_json::Value::Null) => true,
        Some(named) => named.as_str() == Some(session),
    };
    person && own_session
}

#[cfg(test)]
mod tests {
    use super::*;

    fn update(entries: &[(u64, u32, &str)]) -> AwarenessUpdate {
        AwarenessUpdate {
            clients: entries
                .iter()
                .map(|(client, clock, json)| {
                    (
                        ClientID::new(*client),
                        AwarenessUpdateEntry {
                            clock: *clock,
                            json: Arc::from(*json),
                        },
                    )
                })
                .collect(),
        }
    }

    fn clients(update: Option<AwarenessUpdate>) -> Vec<(u64, u32, String)> {
        let mut out: Vec<_> = update
            .map(|u| u.clients)
            .unwrap_or_default()
            .into_iter()
            .map(|(client, entry)| (client.get(), entry.clock, entry.json.to_string()))
            .collect();
        out.sort();
        out
    }

    const SAM: &str = r#"{"user":{"userId":"u_sam","name":"Sam Taylor"},"cursor":null}"#;
    const ALEX: &str = r#"{"user":{"userId":"u_alex","name":"Alex Morgan"}}"#;

    #[test]
    fn a_session_holds_a_few_small_entries() {
        let now = Instant::now();
        let mut room = Awareness::default();
        let sam: Arc<str> = Arc::from("s_sam");
        let many: Vec<(u64, u32, &str)> = (1..=6).map(|client| (client, 1, SAM)).collect();
        let passed = clients(room.apply(&sam, "u_sam", update(&many), now));
        assert_eq!(passed.len(), CLIENTS_PER_SESSION);
        // Once one is removed and forgotten, another may come in.
        let big = format!(
            r#"{{"user":{{"userId":"u_sam"}},"pad":"{}"}}"#,
            "x".repeat(STATE_BYTES)
        );
        assert!(
            room.apply(&sam, "u_sam", update(&[(1, 2, &big)]), now)
                .is_none()
        );
        assert_eq!(
            room.remove_session("s_sam").map(|u| u.clients.len()),
            Some(4)
        );
        assert_eq!(
            clients(room.apply(&sam, "u_sam", update(&[(9, 1, SAM)]), now)).len(),
            1
        );
    }

    #[test]
    fn only_a_sessions_own_entries_for_its_own_person() {
        let now = Instant::now();
        let mut room = Awareness::default();
        let sam: Arc<str> = Arc::from("s_sam");
        let alex: Arc<str> = Arc::from("s_alex");

        // Sam introduces client 1; an entry claiming to be Alex is dropped.
        let passed = room.apply(&sam, "u_sam", update(&[(1, 1, SAM), (2, 1, ALEX)]), now);
        assert_eq!(clients(passed), [(1, 1, SAM.to_string())]);
        // Alex can't take over, or remove, Sam's client id.
        assert!(
            room.apply(&alex, "u_alex", update(&[(1, 5, ALEX)]), now)
                .is_none()
        );
        assert!(
            room.apply(&alex, "u_alex", update(&[(1, 1, NULL)]), now)
                .is_none()
        );
        // Stale clocks are dropped; newer ones pass.
        assert!(
            room.apply(&sam, "u_sam", update(&[(1, 1, SAM)]), now)
                .is_none()
        );
        assert_eq!(
            clients(room.apply(&sam, "u_sam", update(&[(1, 2, SAM)]), now)),
            [(1, 2, SAM.to_string())]
        );
        // Not JSON, or no user: dropped.
        assert!(
            room.apply(&sam, "u_sam", update(&[(3, 1, "{")]), now)
                .is_none()
        );
        assert!(
            room.apply(&sam, "u_sam", update(&[(3, 1, "{}")]), now)
                .is_none()
        );

        // A session joining gets what's current.
        room.apply(&alex, "u_alex", update(&[(2, 1, ALEX)]), now);
        assert_eq!(
            clients(room.current(now)),
            [(1, 2, SAM.to_string()), (2, 1, ALEX.to_string())]
        );
        assert!(room.current(now + STALE_AFTER).is_none());

        // The owner removes its entry with the same clock.
        assert_eq!(
            clients(room.apply(&sam, "u_sam", update(&[(1, 2, NULL)]), now)),
            [(1, 2, NULL.to_string())]
        );
        assert_eq!(clients(room.current(now)), [(2, 1, ALEX.to_string())]);

        // An entry naming another session is dropped; naming its own is fine.
        let elsewhere = r#"{"user":{"userId":"u_sam"},"session":"s_alex"}"#;
        assert!(
            room.apply(&sam, "u_sam", update(&[(4, 1, elsewhere)]), now)
                .is_none()
        );
        let own = r#"{"user":{"userId":"u_sam"},"session":"s_sam"}"#;
        assert_eq!(
            clients(room.apply(&sam, "u_sam", update(&[(4, 1, own)]), now)),
            [(4, 1, own.to_string())]
        );
        room.apply(&sam, "u_sam", update(&[(4, 1, NULL)]), now);

        // Leaving removes the rest, one clock on, and frees the client ids.
        assert_eq!(
            clients(room.remove_session("s_alex")),
            [(2, 2, NULL.to_string())]
        );
        assert!(room.current(now).is_none());
        assert_eq!(
            clients(room.apply(&sam, "u_sam", update(&[(2, 1, SAM)]), now)),
            [(2, 1, SAM.to_string())]
        );
    }
}
