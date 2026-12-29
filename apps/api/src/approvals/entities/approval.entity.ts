import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  type Relation,
} from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Run } from '../../runs/entities/run.entity.js';
import { AgentConnection } from '../../agent-connections/entities/agent-connection.entity.js';
import { ApiKey } from '../../api-keys/entities/api-key.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import type { RaiseKind } from '../../routines/lib/routine-raises.js';
import type { PermissionMode, RunMode } from '../../runs/lib/run-types.js';

export const APPROVAL_STATUSES = ['pending', 'allowed', 'denied', 'canceled', 'expired'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const APPROVAL_DECISIONS = ['allow_once', 'always_allow', 'deny'] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

/**
 * Who waits for the answer: the runner, for a coding agent's own tools, until `expiresAt`
 * (`worker`, the name from before the runner); or the MCP server, which holds the agent's tool
 * call until `expiresAt`.
 */
export const APPROVAL_SOURCES = ['worker', 'mcp'] as const;
export type ApprovalSource = (typeof APPROVAL_SOURCES)[number];

const list = (values: readonly string[]) => values.map((value) => `'${value}'`).join(', ');

/**
 * What a card carries beside its input: `kind` says which. `start` (a start_helpers card): the plan
 * the API checked, as contracts/agent-swarms.md, "Approvals" shows it, and `forced` when it asks
 * whatever its rule says (no Always allow). `ask_person` and `ask_to_merge` (decision cards): their
 * key in the conversation, a merge card's pull request, and when the answer reached the run. `plan`:
 * a plan-first run's plan (`propose_plan`). `routine`: what an agent's change would give a routine
 * more of (contracts/routines.md, "A routine's own rules"), so nothing else is let through on it.
 */
export type ApprovalCard =
  | { kind: 'start'; start: Record<string, unknown>; forced?: 'private_context' | 'plan' | null }
  | {
      kind: 'ask_person' | 'ask_to_merge';
      /** The agent's id for the card (`ask_to_merge`: `owner/name#number`): asking again with it replaces the card. */
      key: string;
      /** A merge card's pull request as the API last read it; `checkedAt` when. */
      pullRequest?: Record<string, unknown> | null;
      checkedAt?: string | null;
      /** The repo mount a merge card's pull request is in. */
      mountId?: string | null;
      /** When the answer reached the run (a wake, a prompt, a message or a new run); null until then. */
      deliveredAt?: string | null;
    }
  | {
      /**
       * A plan-first run's plan (contracts/agent-runs.md, "Plan first"): what it proposed, the mode it
       * works in once approved, and the person's answer once they gave one.
       */
      kind: 'plan';
      plan: { summary: string; steps: string[]; details: string | null };
      mode: RunMode;
      /** `ask`: once approved, the run still asks before each change (contracts/agent-runs.md, "Ask"). Absent without it. */
      permissionMode?: PermissionMode;
      answer?: 'approved' | 'changed' | 'canceled' | null;
    }
  | { kind: 'routine'; /** Null: a second routine with a name there is already. */ routineId: string | null; raises: RaiseKind[] };

/**
 * A tool call waiting for the person a run acts for (contracts/agent-runs.md, "Approvals").
 * The runner, or the MCP server for a call it holds, picks the id and sends it in
 * `approval.requested`; the API stores it. `canceled` means the run ended before anyone
 * answered, and `expired` that nobody answered in time.
 */
@Entity({ name: 'approvals' })
@Index(['workspaceId', 'requestedFor', 'status', 'createdAt'])
// Partial indexes for the run-events leader's approval sweeps, created by a migration:
@Index('idx_approvals_mcp_pending_expires_at', { synchronize: false })
@Index('idx_approvals_worker_decided_at', { synchronize: false })
// Decision cards by run: open ones, and answers not yet delivered (migration 1796500500000-DecisionCardsAndPlans).
@Index('idx_approvals_decision_cards', { synchronize: false })
@Check(`"status" IN (${list(APPROVAL_STATUSES)})`)
@Check(`"decision" IS NULL OR "decision" IN (${list(APPROVAL_DECISIONS)})`)
@Check(`"source" IN (${list(APPROVAL_SOURCES)})`)
// A run's card, a connected agent's, or an API key's (contracts/agents-anywhere.md, "Attribution"): exactly one.
@Check(`num_nonnulls("run_id", "connection_id", "api_key_id") = 1`)
export class Approval {
  @PrimaryColumn({ type: 'uuid' })
  id: string;

  /** The tool's name, as the agent sees it: `write_file`. */
  @Column({ type: 'text' })
  tool: string;

  /** Short and plain: "Save plan.md". */
  @Column({ type: 'text' })
  title: string;

  /** One plain sentence. */
  @Column({ type: 'text' })
  details: string;

  /** The tool's input, with secrets removed. */
  @Column({ type: 'jsonb', default: () => "'{}'" })
  input: Record<string, unknown>;

  @Column({ type: 'text', default: 'pending' })
  status: ApprovalStatus;

  @Column({ type: 'text', nullable: true })
  decision: ApprovalDecision | null;

  /** What the person said with the decision; a denial's reason goes back to the agent. */
  @Column({ type: 'text', nullable: true })
  message: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  @Column({ type: 'text', default: 'worker' })
  source: ApprovalSource;

  /**
   * When the card expires if nobody answers, and the agent is told to carry on without the tool:
   * calls the MCP server holds, and coding agents' own asks. Null: the run waits as long as it
   * takes (cards from before every run had a runner and an expiry).
   */
  @Column({ type: 'timestamptz', nullable: true })
  expiresAt: Date | null;

  /** When the call an allowed approval let through ran. An approval lets one call through. */
  @Column({ type: 'timestamptz', nullable: true })
  usedAt: Date | null;

  /**
   * A write to an app account (contracts/plugins.md, "Approval cards for writes"): the account,
   * the API, the preview of what goes out. Null on every other card.
   */
  @Column({ type: 'jsonb', nullable: true })
  plugin: Record<string, unknown> | null;

  /**
   * What the card carries beside its input (contracts/agent-swarms.md, "Approvals", "Asking the
   * person: decision cards"): a start_helpers card's `start`, or a decision card's key, its pull
   * request and whether its answer reached the run (DecisionCardData). Null on every other card.
   */
  @Column({ type: 'jsonb', nullable: true })
  card: ApprovalCard | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  /** The run that asks; null for a local session's card (`connectionId` or `apiKeyId`). */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  runId: string | null;
  @ManyToOne(() => Run, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'run_id' })
  run?: Relation<Run>;

  /** The connected agent that asks, from the person's own computer (contracts/agents-anywhere.md, "Asking"). */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  connectionId: string | null;
  @ManyToOne(() => AgentConnection, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'connection_id' })
  connection?: Relation<AgentConnection>;

  /** The API key whose client asks (scripts and agents that can't sign in). */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  apiKeyId: string | null;
  @ManyToOne(() => ApiKey, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'api_key_id' })
  apiKey?: Relation<ApiKey>;

  /** A local session's agent as the card shows it: "Claude Code on Alex's Mac". Null on a run's card. */
  @Column({ type: 'jsonb', nullable: true })
  agent: { id: string | null; name: string; device: string | null } | null;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** The person the run acts for. Only they can decide. */
  @Column({ type: 'uuid' })
  requestedFor: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'requested_for' })
  requester?: Relation<User>;

  @Column({ type: 'uuid', nullable: true })
  decidedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'decided_by' })
  decider?: Relation<User>;
}
