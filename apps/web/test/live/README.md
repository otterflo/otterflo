# Live interop (opt-in)

`apps/web/test/live/run.sh [checkout]` runs the web app's live client (`src/lib/live`, `src/features/live`) against the storage service's live server over real WebSockets: a throwaway Postgres in Docker, a stand-in key set that signs the access tokens, and the server built from the checkout (this one by default). It checks presence and its cut by access, seeding once, edits converging, saves with who edited, an agent's write merging, read-only sessions refused, and a tab coming back as its own session. Never in CI.
