/**
 * A person's cloud machine (contracts/agent-runs.md, "A person's cloud machine"): Claude Code on
 * their own Claude plan, in a machine of their own where they sign in to Claude themselves.
 */

export type MachineState = "creating" | "ready" | "paused" | "resuming" | "gone";
export type MachineSignIn = "signed_out" | "signing_in" | "signed_in";
export type MachineEndReason = "forgotten" | "expired" | "sandbox_lost" | "access_lost" | "turned_off";

export interface MachineAccount {
  method: string | null;
  email: string | null;
  plan: string | null;
  /** The latest date Claude Code expects its sign-in to end, or null when it doesn't say. */
  loginExpiresAt: string | null;
}

/** While the server or the workspace turned machines off ("Turned off"). */
export interface MachineOff {
  reason: "server" | "workspace" | "suspended";
  since: string;
  deletesAt: string;
  message: string;
}

export interface Machine {
  id: string;
  workspaceId: string;
  person: { userId: string; name: string };
  state: MachineState;
  signIn: MachineSignIn;
  account: MachineAccount | null;
  claudeCodeVersion: string | null;
  /** Its runs going now. */
  runs: string[];
  lastUsedAt: string;
  expiresAt: string | null;
  createdAt: string;
  off: MachineOff | null;
  endedAt: string | null;
  endReason: MachineEndReason | null;
}

export interface MachineEnvelope {
  machine: Machine | null;
  /** Whether this server offers cloud machines: nothing of them shows when it doesn't. */
  offered: boolean;
}

export interface TerminalRef {
  id: string;
  expiresAt: string;
}

export type TerminalEndReason = "exited" | "closed" | "expired" | "machine_gone";

/** What the person's stream of a sign-in terminal gets. */
export type TerminalEvent =
  | { type: "output"; bytes: Uint8Array }
  | { type: "ended"; reason: TerminalEndReason; signIn: MachineSignIn; message: string | null };
