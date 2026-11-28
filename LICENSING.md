# Licensing

Copyright © 2026 The Otterflo Authors.

| What | License | File |
|---|---|---|
| Everything in this repository, unless a folder has its own license | GNU Affero General Public License v3.0 only (`AGPL-3.0-only`) | [LICENSE](LICENSE) |
| `crates/otterflo-chunk`: chunking and hashing, shared by every client | MIT | [crates/otterflo-chunk/LICENSE](crates/otterflo-chunk/LICENSE) |
| `crates/otterflo-sync`: the sync engine, used by the desktop app and the CLI | MIT | [crates/otterflo-sync/LICENSE](crates/otterflo-sync/LICENSE) |
| `crates/otterflo-fuse`: the lazy workspace view, mounted in agents' sandboxes (Linux FUSE) | MIT | [crates/otterflo-fuse/LICENSE](crates/otterflo-fuse/LICENSE) |
| `crates/otterflo-model-proxy`: the model proxy's rules (routes, request checks, headers, usage reading, pricing), shared by the runner and Otterflo Cloud's model gateway | MIT | [crates/otterflo-model-proxy/LICENSE](crates/otterflo-model-proxy/LICENSE) |
| `ee/`: enterprise features, once there are any | Source-available under a commercial license; production use needs a subscription | `ee/LICENSE`, added with the first feature |

Code that runs on people's machines and is meant to be embedded in other software will be MIT-licensed: the sync engine, the client core, the CLI and the SDKs. Each of those folders gets its own LICENSE file when its code is added.

## What the AGPL means here

- You can use, change and self-host Otterflo.
- If you run a modified version of the server or the web app for other people over a network, you must offer those people the source code of your version.

## Trademarks

The licenses cover the code, not the Otterflo name or logo. See [TRADEMARK.md](TRADEMARK.md).

## Contributing

Before outside contributions are accepted, contributors will be asked to sign a contributor license agreement. It grants a license to the contribution; contributors keep their copyright.
