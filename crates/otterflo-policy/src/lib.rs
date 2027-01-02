//! What Otterflo keeps out of what agents send, in Rust: tool inputs on approval cards and steps
//! with secrets removed (`redact`), and text shaped like an Anthropic credential (`tokens`). The
//! runner and the desktop app apply these rules; the product API and the built-in agent apply the
//! same ones from `packages/policy`. The rules are written down in `packages/policy/README.md`,
//! and both implementations pass every case in `packages/policy/cases`.
//!
//! In Rust alone: values replaced with their names (`mask`), and files that hold keys, by name
//! (`private_files`) and by what is in them (`private_values`).

mod base64;
pub mod mask;
pub mod private_files;
pub mod private_values;
pub mod redact;
pub mod text;
pub mod tokens;

#[cfg(test)]
mod testing;

pub use base64::{base64_size, loose_base64_bytes};
pub use mask::{MIN_VALUE_CHARS, Mask};
pub use redact::{
    COUNT_WORDS, FOLD_BUDGET, MAX_INPUT_BYTES, MAX_INPUT_DEPTH, MAX_INPUT_ITEMS, MAX_INPUT_KEYS,
    MAX_KEY_CHARS, ORDINARY_WORDS, PASS_WORDS, REMOVED, SECRET_WORDS, SecretKind, hides_value,
    hides_value_within, names_secret, redact_input, secret_kind, secret_kind_within,
};
pub use tokens::{
    MAX_TOKEN_DEPTH, TOKEN_MASK, TOKEN_PREFIX, TokenFinding, holds_token, holds_token_bytes,
    is_token_char, mask_tokens, mask_tokens_value, token_finding, value_holds_token,
};
