// The agents' versions in the sandbox images, each set here and nowhere else. Read as text, a
// line `export const NAME = '…';` each, by the Makefile (to build and tag the images), the
// runner (apps/runner/build.rs, to find them) and scripts/smoke.sh. Nothing imports this file.

/** OpenCode, @opencode/cli (MIT): `make sandbox-image`. */
export const OPENCODE_VERSION = '2.3.2';
/** Claude Code through @agentclientprotocol/claude-agent-acp: `make sandbox-image-claude-code`. */
export const CLAUDE_CODE_VERSION = '0.109.1';
/** Codex through @agentclientprotocol/codex-acp: `make sandbox-image-codex`. */
export const CODEX_VERSION = '2.9.0';
/**
 * Otterflo's built-in agent (apps/agent), as its own ACP image (contracts/builtin-agent.md):
 * `make sandbox-image-agent`. Raise it when the agent changes, or crates/otterflo-fuse,
 * which its template on E2B is built with.
 */
export const OTTERFLO_AGENT_VERSION = '0.8.2';
