# otterflo-model-proxy

The rules Otterflo applies to agents' model calls (`contracts/agent-runs.md`, "Model proxy"), in one place, so the runner's model proxy (`apps/runner/src/proxy.rs`) and Otterflo Cloud's model gateway (`contracts/cloud-services.md`, "Models") apply the same ones. It holds no server, keys, budgets or prices: those are each caller's.

License: MIT (`LICENSE`), like `crates/otterflo-chunk`.

## Layout

| File | What |
|---|---|
| `src/routes.rs` | `Api`, the calls that are forwarded (`route`), path normalization, the run token from `x-api-key` or `Authorization: Bearer` |
| `src/calls.rs` | What a call may hold: fields, tools and content per API; MCP servers, server tools, stored prompts and content from URLs refused; web search and fetch only when allowed |
| `src/body.rs` | A call's body parsed, checked and written afresh from the checked fields; its model; usage asked for in OpenAI-style streams |
| `src/headers.rs` | The Anthropic headers that go on (`anthropic-version`, the allowed `anthropic-beta` values); the response headers that come back |
| `src/usage.rs` | `UsageReader`: token counts from plain and streamed answers (Anthropic, Chat Completions, Responses), and whether the final counts were seen |
| `src/stream.rs` | `Metered`: an answer streamed through unchanged and settled once (end, break, hang-up); `charge`: a call without final counts counts at its worst case |
| `src/pricing.rs` | `StepUsage`, `Rates`, a call's cost at given rates, and its worst case before it goes out |

## Tests

`cargo test -p otterflo-model-proxy`. The runner's model proxy tests (`cargo test -p otterflo-runner`) run the whole proxy over HTTP against a scripted provider.

## Users outside this repository

Otterflo Cloud's model gateway depends on this crate from a pinned release tag of this repository.
