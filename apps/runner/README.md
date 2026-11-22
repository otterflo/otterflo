# Runner

The one program that carries out every agent run. Rust.

It holds one or both kinds of connection:

- **Server:** inside an Otterflo deployment, taking runs for every workspace from the job queue. This replaces the TypeScript worker in `apps/agents`.
- **Remote:** on a company's own machine or network, or as the desktop app on a person's Mac, dialing out to the API with a token for one workspace or one person. Next to the company's database and tools, it gives agents read-only, masked access without credentials ever leaving that network.

For each run it starts a sandbox, starts the agent inside it (the built-in agent too, as its own image speaking ACP), serves the model proxy, relays approvals and streams events back.

Status: planned. See "Runners" in [docs/architecture.md](../../docs/architecture.md).
