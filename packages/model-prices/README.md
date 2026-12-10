# @otterflo/model-prices

Every model price Otterflo counts with, in one file: `prices.json`. Both languages read it, so the runner and the product API can't price a call differently:

- **Rust:** the model proxy crate (`crates/otterflo-model-proxy`) reads it when it compiles. Its build script checks the file first (`src/price_file.rs`), so a file it can't read fails the build instead of a run. The runner prices every model call with it (`apps/runner/src/prices.rs`).
- **TypeScript:** the product API imports this package (`index.js`, typed by `index.d.ts`) for the calls it makes itself (search answers, memory extraction, images, dictation), call floors, and which models have a price or see images (`apps/api/src/spend/lib/model-rates.ts`, `prices.ts`).

`cases.json` holds shared cases that both languages run: what a call costs on a given day with given prices, its worst case, how each provider's usage is read, and what a recording of so many seconds costs on a transcription model. A change to either side's arithmetic fails the other's tests.

License: MIT (`LICENSE`), like the model proxy crate.

## What's in `prices.json`

| Field | What |
|---|---|
| `sources` | Each provider's pricing page, by provider id |
| `cacheWrites` | Input written to the prompt cache costs `fiveMinutes` or `oneHour` times the input price, on the `providers` whose APIs write it at a price. A call's worst case reserves its input at `oneHour` there |
| `webSearches.dollars` | One web search on the provider's side, in US dollars. A provider that isn't here has no price for searches, so the model proxy refuses them |
| `models` | Each model's `rates` (`input`, `output`, `cachedInput`, in US dollars per million tokens; a `cachedInput` of null means cached input costs the input price), its `longContext` tier (a call whose input is over `over` tokens counts at the tier's rates, the whole call) or null, its dated `changes`, whether it sees `images`, and the day its price was `checked` |
| `imageModels` | The models `generate_image` can use: their `rates` (input; text and thinking output; the image's own tokens), the `imageTokens` one image of each size counts as, and `maxOutputTokens`. Only the API prices these |
| `transcriptionModels` | The models dictation can use (`contracts/product-api.md`, "Dictation"): `dollarsPerMinute`, US dollars per minute of audio, as their providers bill them, by the audio's length rather than by tokens. A recording costs its seconds ÷ 60 × `dollarsPerMinute`, unrounded. The product API prices dictation with it, and Otterflo Cloud's model gateway reads it through the crate (`prices::transcription_model`) |

A change replaces the model's rates and its long-context tier from its day on (midnight UTC). Each change states its own `longContext`, null or not, so one can't drop a tier by leaving it out.

## Adding a model

1. Read its prices on the provider's own pricing page. Never guess a price: a model without one is left out, and runs on it report no cost.
2. Add an entry to `models`: its `provider` and `id` (as runs name the model), `checked` (today), `rates`, `longContext` and `changes`, and `images`. A new provider needs its page in `sources` too.
3. Offer it in the product: `PROVIDER_MODELS` and its display name in `apps/api/src/model-providers/lib/model-catalog.ts`, and its thinking levels in `routing-catalog.ts` if Auto may pick it.
4. Run `cargo test -p otterflo-model-proxy` and `pnpm --filter @otterflo/api test`. The cases in `cases.json` name the rates they expect, so a price change to a model they use changes those cases too.

A transcription model goes in `transcriptionModels` instead: its `provider`, `id`, `checked` and `dollarsPerMinute`, from the provider's page. Add a `transcription` case for it in `cases.json`.

A price the provider announces for a later day goes in `changes`, with that day in `from`, so calls count at the new price from its day without a release.

## Otterflo Cloud

Otterflo Cloud's model gateway counts its calls with the cloud's own catalog, and sends each model's rates and long-context tier in its model list; a run on the cloud's models counts at those, over this table. The cloud can read this file from a pinned product release later, as its gateway already depends on the model proxy crate. Anything that builds the crate from a copy of this repository needs `packages/model-prices/prices.json` beside it.
