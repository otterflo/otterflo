//! The rules a model proxy applies to agents' model calls (contracts/agent-runs.md, "Model
//! proxy"), shared by the runner's model proxy (`apps/runner/src/proxy.rs`) and Otterflo Cloud's
//! model gateway, so both apply the same ones:
//!
//! - [`routes`]: which calls are forwarded, by API, method and path;
//! - [`calls`] and [`body`]: what a call may hold (fields, tools, content), checked and written
//!   afresh, so the provider can't reach the internet for the sandbox;
//! - [`headers`]: which headers go on and come back;
//! - [`usage`] and [`stream`]: reading token counts from plain and streamed answers as they pass
//!   through, and settling each call once;
//! - [`pricing`]: what a call costs at given rates, and its worst case before it goes out;
//! - [`prices`]: Otterflo's price table (packages/model-prices/prices.json, read when the crate
//!   compiles), which the product API reads too, and the prices a run brings for other models.
//!
//! The keys, the budgets and the server are the caller's, and so are the rates when it has its own
//! (Otterflo Cloud's model gateway prices with its catalog).

pub mod body;
pub mod calls;
pub mod headers;
mod price_file;
pub mod prices;
pub mod pricing;
pub mod routes;
pub mod stream;
pub mod usage;

pub use pricing::{BYTES_PER_INPUT_TOKEN, DEFAULT_MAX_OUTPUT_TOKENS, MIN_OUTPUT_TOKENS};
