# otterflo-policy

What Otterflo keeps out of what agents send, in Rust: a tool call's input as approval cards show and store it, secrets removed and at most 64 KiB (`redact`), and text shaped like an Anthropic credential (`tokens`). The runner and the Mac app use it; the product API and the built-in agent apply the same rules from `packages/policy`.

The rules are written down in [`packages/policy/README.md`](../../packages/policy/README.md), and both implementations pass every case in `packages/policy/cases`.

License: MIT (`LICENSE`), like `crates/otterflo-chunk`.

## Layout

| File | What |
|---|---|
| `src/redact.rs` | `redact_input`, `secret_kind`, `hides_value`, the limits and the secret words |
| `src/tokens.rs` | `holds_token`, `mask_tokens`, `holds_token_bytes`, `token_finding`, `mask_tokens_value` |
| `src/text.rs` | NUL dropped, text cut by characters |
| `src/base64.rs` | Standard base64 read strictly (`base64_size`) and any base64 read loosely (`loose_base64_bytes`) |
| `src/testing.rs` | The shared cases with their generators expanded, for the tests |

## Tests

`cargo test -p otterflo-policy`: each rule against every shared case, and each output redacted again unchanged.
