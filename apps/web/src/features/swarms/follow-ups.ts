/*
 * A lead's messages to an agent it started (contracts/agent-swarms.md, "`message_helper`"): the
 * helper's own events carry each as `run.follow_up` where it came in (a queued one at the turn it
 * reached, a steer where it cut in, a follow-up run at its start), and its session shows them from
 * "Claude Code (lead)". Plain data.
 */

/** Who sent it: the lead's run (null for a local agent's swarm) and its agent. */
export interface FollowUpFrom {
  runId: string | null;
  agent: { id: string; name: string };
}

/** `queue`: given at the end of a turn; `interrupt`: the lead cut the turn short to give it. */
export type FollowUpMode = "queue" | "interrupt";

export interface FollowUpEvent {
  type: "run.follow_up";
  seq: number;
  from: FollowUpFrom;
  text: string;
  mode: FollowUpMode;
}

/** The block a follow-up makes in its helper's session, where it came in. */
export interface FollowUpBlock {
  kind: "follow_up";
  key: string;
  from: FollowUpFrom;
  text: string;
  mode: FollowUpMode;
  /** When it came (ms), when the stream dated it. */
  at: number | null;
}

type Data = Record<string, unknown>;

const str = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);

/** `run.follow_up`'s data, or null when it isn't what the contract says. */
export function parseFollowUp(seq: number, data: Data): FollowUpEvent | null {
  const text = typeof data.text === "string" ? data.text.trim() : "";
  const from = data.from && typeof data.from === "object" ? (data.from as Data) : null;
  const agent = from?.agent && typeof from.agent === "object" ? (from.agent as Data) : null;
  const agentId = str(agent?.id);
  if (!text || !agentId) return null;
  return {
    type: "run.follow_up",
    seq,
    from: { runId: str(from?.runId), agent: { id: agentId, name: str(agent?.name) ?? "" } },
    text,
    mode: data.mode === "interrupt" ? "interrupt" : "queue",
  };
}

export function followUpBlock(event: FollowUpEvent & { at?: number }): FollowUpBlock {
  return { kind: "follow_up", key: `follow-up-${event.seq}`, from: event.from, text: event.text, mode: event.mode, at: event.at ?? null };
}

/** "Claude Code (lead)": who a follow-up is from, as the helper's session names it. */
export function followUpAuthor(from: Pick<FollowUpFrom, "agent">): string {
  const name = from.agent.name.trim();
  return name ? `${name} (lead)` : "Its lead";
}

/** What it says about how it came in: a steer cut the turn short. */
export function followUpNote(mode: FollowUpMode): string | null {
  return mode === "interrupt" ? "Cut in" : null;
}
