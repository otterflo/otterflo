# @otterflo/policy

What Otterflo keeps out of what agents send: secrets in the tool inputs that approval cards show and store, and text shaped like an Anthropic credential. One rule each, written down here and implemented twice:

| Language | Where | Who applies it |
|---|---|---|
| TypeScript | `packages/policy` (this package: plain JavaScript with types, no build step, Node only) | The product API (cards it makes, every card it stores, MCP calls on a person's cloud machine) and the built-in agent (its steps' input) |
| Rust | `crates/otterflo-policy` | The runner (its cards, its steps' input, a machine run's events and pushes) and the Mac app (its cards) |

Both pass every case in `cases/`: `cases/redaction.json` and `cases/credentials.json`, input and expected output. A change to a rule changes both implementations and the cases in one pull request. License: MIT (`LICENSE`), like `crates/otterflo-chunk`.

## Tool inputs

`redactInput` (TypeScript) and `redact_input` (Rust) turn a tool call's input into what a card shows and stores, and what the built-in agent sends as its steps' input. The API applies it again to every card it takes in, whatever sent it, so a runner, the Mac app or a person's own runner that skipped it still stores nothing it shouldn't. Applied to its own output it changes nothing.

1. **Shape.** No input is `{}`. An object is read as it is. Anything else is `{ "value": input }`, and its depth counts from that object.
2. **Keys first.** The input's own keys are made safe (below) before anything reads them, so a second pass reads the same keys.
3. **A harness's cut.** A top-level `inputTruncated: true` is set aside and comes back on the output. Any other `inputTruncated` value is an ordinary key.
4. **The input's own file.** A top-level `contentBase64` that is standard base64 (below) is decoded. Text (UTF-8 without NUL) is shown as `content`, cut as text is, unless the input has a `content` of its own: then the file stays as its letters, so it never takes another value's place. Other bytes become `[a binary file: chart.png, 3.0 MB, image/png, sha256 1a2b3c4d5e6f]`: the last part of the input's string `path` (left out when there is none), the size, the type by the first bytes (PNG, JPEG, GIF, WebP, PDF, zip, else `application/octet-stream`; a zip named `.docx`, `.xlsx` or `.pptx` is that Office type) and the first 12 hex digits of its SHA-256.
5. **Cleaning**, at a string length L:
   - A string drops NUL and lone UTF-16 surrogates become U+FFFD (judged by the units beside them, before NUL goes). Then it keeps at most L characters (code points), the last of them `…` when it was cut.
   - Numbers, booleans and null stay.
   - An object or list at depth 32 or deeper (the input is at 0) becomes `…`. Real inputs nest far less (a filter of nested and/or groups, a page of blocks), and the 64 KiB cap bounds their size.
   - A list keeps its first 500 items.
   - An object's keys are cleaned as strings are. Two keys that become the same keep the one whose own key comes first in code point order. An object of more than 200 keys keeps the 200 first in code point order. Both choices are by code point order because each language walks an object in its own order.
   - A key names a secret, and its value becomes `[removed]`, when its letters and digits, once folded, hold a secret word anywhere. Folding goes one character at a time: NFKD, then Unicode's lowercase, then combining marks dropped, so fullwidth `ＰＡＳＳＷＯＲＤ`, `paſsword`, `pásswörd` and `CREDENTİAL` are plain letters. Everything that isn't a letter or digit (`\p{Alphabetic}`, `\p{N}`) is dropped for this: `_ - . : /`, spaces, dashes and format characters such as zero-width spaces and direction marks, so `api–key`, `api:key` and `private\u200Ekey` count. The secret words are `password`, `passwd`, `passphrase`, `token`, `secret`, `apikey`, `credential`, `cookie`, `authorization`, `privatekey` and `bearer`, so joined words and plurals count too (`accesstoken`, `dbpassword`, `apiKeys`, `access_tokens`). One scan reads the letters: at each place an ordinary word that holds a secret word is passed over whole (`secretary`, `secretariat`, `tokenizer`, `tokenize`, `tokenized`, `tokenization`), else every secret word starting there counts.
   - `pass` counts as a word of its own (`pass`, `db_pass`, `pass1`) or the end of one (`userpass`), anywhere in the key. A key's words split at anything that isn't a letter or digit (format characters and marks aside), before an uppercase letter after a lowercase one, before the last of a run of uppercase letters followed by a lowercase one, and between digits and letters; case and digits are Unicode's properties (`\p{Uppercase}`, `\p{Lowercase}`, `\p{N}`; Rust's `is_uppercase` and the rest). Words ending in `pass` that name no secret stay: `bypass`, `compass`, `encompass`, `overpass`, `underpass`, `surpass`, `trespass`. So do `passage`, `passenger`, `passive` and `passport`, where `pass` isn't a word.
   - A key whose only secret word is `token` keeps a number or a boolean under it only when it reads as a number of tokens: the word `tokens` (`input_tokens`, `max_tokens`), or `token` beside a count word (`max`, `min`, `num`, `count`, `total`, `used`, `usage`, `limit`, `budget`, `remaining`, `input`, `output`, `prompt`, `completion`, `cached`, `reasoning`: `token_count`, `max_token`). `verification_token: 482913` and `otp_token: 123456` are hidden: a number can be a code. A string under any of them is hidden.
   - A key longer than 4,096 characters, before or after folding, has its value removed unread. So does every key met once the input's folding budget is spent: 2,000,000 characters of folding for all of one input's keys, read in code point order within each object, depth first, so every language runs out at the same key. A hostile input (thousands of keys of a ligature that folds to 18 characters) costs at most that much.
   - A `contentBase64` that is standard base64, below the top level, becomes `[a binary file of 3.0 MB]`, by its size alone.
   - Anything cut (a string, a list, an object, a depth, two keys made one) sets `inputTruncated: true` on the output.
6. **Size.** The output, as compact JSON in UTF-8 with numbers as JavaScript reads and writes them (`JSON.stringify`: `1e20` is `100000000000000000000`, `100.0` is `100`, `1e21` is `1e+21`, and a whole number past 2^53 is the nearest double, so `9999999999999999999` is `10000000000000000000`), is at most 64 KiB (65,536 bytes). With strings at 65,536 characters it either fits or it doesn't. If not, and it doesn't fit with every string at one character either, the output is `{ "note": "The input was too large to show.", "inputTruncated": true }`; otherwise L is the largest from 1 to 65,535 whose output fits, found by binary search. Rust measures numbers the way JavaScript reads and writes them too, and reads them exactly (serde_json's `float_roundtrip`), so the API, which measures with `JSON.stringify`, never cuts a runner's card again.

Standard base64 is A–Z, a–z, 0–9, `+` and `/`; spaces, tabs, line breaks and NUL anywhere (NUL is dropped from every stored string, so a file must read the same before and after); at most two `=`, only at the end; and a multiple of four letters counting them: the rule write_file checks. Sizes are `48 KB` (rounded, at least 1), `3.0 MB` from 1 MiB and `12 MB` from 10 MiB, halves rounding up.

A card whose input carries `inputTruncated: true` can't be allowed unseen: the web app offers Look first instead of Allow. So a call whose input is over 64 KiB, such as Claude Code writing a file that large, can't be allowed from its card under an Ask rule: the person looks first, or allows the tool by its rule.

The runner's `step.started` input is its own projection (string arguments cut to 4,096 characters, for chat sharing's places): it removes the same keys' values, through `hides_value`.

Known limits, both languages alike:

- Each language folds with its own Unicode tables, which can be a Unicode version apart (Node's and the Rust crate's), so code points assigned in between fold differently, and a few dozen secret-key decisions can differ. The API redacts every card again on its way in and hides whatever either side hides, so this only ever hides more. A shared, generated folding table would make them one.
- Look-alike letters from other scripts (Cyrillic `р`, `а`, `ѕ` in `раѕѕword`) aren't folded to Latin ones: NFKD keeps them apart. Such a key isn't read as a secret.

## Anthropic credentials

Text shaped like an Anthropic credential never leaves a person's cloud machine through Otterflo (contracts/agent-runs.md, "Hardening").

- **In text**: `sk-ant-` followed by at least one ASCII letter, digit, `_` or `-`, read as the text will be stored: without NUL, so `sk-\u0000ant-…` is one too. `holdsAnthropicToken` / `holds_token` say whether text holds one. `maskAnthropicTokens` / `mask_tokens` replace each one, with every such character after it, by `[Anthropic credential]`, and return text holding one without its NUL; the prefix alone stays.
- **In bytes** (a file): the prefix's bytes followed by such a byte, NUL bytes skipped, so UTF-16 text counts (`bytesHoldAnthropicToken` / `holds_token_bytes`).
- **In a value** (an MCP call's arguments, a run's events): `anthropicTokenFinding` / `token_finding` look at every string and every object key. A `contentBase64` string is read as its letters and as its bytes, decoded as loosely as any decoder might, two ways: every letter of either base64 alphabet in turn with anything else skipped, and the same with each run of `=` ending a piece, so the next letter starts a new byte (`QQ==` and then a credential's base64). No decoder finds a credential the check missed. An object or list deeper than 32 (the value is at 0) is never passed unchecked: with no credential found anywhere, the finding is `too_deep`, and the API refuses the call as it refuses one holding a credential. A credential found anywhere wins over depth.
- **Masking a value** (`maskAnthropicTokensIn` / `mask_tokens_value`): every string and key masked; a `contentBase64` holding one becomes `[Anthropic credential]` whole; anything deeper than 32 becomes `…`. Two keys masked alike keep the one first in code point order.

The runner drops NUL from a run's events before it masks them (its own secrets and, on a machine, credentials), and masks a card's input and a step's arguments before it cuts them, so no secret is cut in two and left half shown.

The runner's save-back from a person's cloud machine is stricter: it refuses any changed file holding the prefix at all, bare `sk-ant-` included, with `grep -F` over every changed file (apps/runner/src/machines.rs, `refuse_token_files`). That check isn't one of these rules and has no cases here.

## Tests

| What | Command |
|---|---|
| This package against the cases | `pnpm --filter @otterflo/policy test` |
| The crate against the same cases | `cargo test -p otterflo-policy` |
| The API's ingest and MCP refusal against them | `pnpm --filter @otterflo/api exec vitest run src/runs/lib/__tests__/run-event-data.spec.ts src/machines/lib/__tests__/anthropic-tokens.spec.ts` |

In the case files, an object with one `$` key is a generator, so large inputs stay short: `$repeat`, `$concat`, `$utf16`, `$base64`, `$bytes`, `$range`, `$fill`, `$keys`, `$entries`, `$merge`, `$nest` and `$nestList`. `@otterflo/policy/cases` (`cases.js`, for tests; it isn't shipped) reads and expands them, and the crate's `src/testing.rs` expands them the same way. Rust strings can't hold a lone surrogate, so the crate reads `$utf16` with `String::from_utf16_lossy`, which gives the U+FFFD the rule makes of one.
