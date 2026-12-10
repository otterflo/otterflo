import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { ChatMessage } from '../../chats/entities/chat-message.entity.js';
import { Chat } from '../../chats/entities/chat.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { Runner } from '../../runners/entities/runner.entity.js';
import {
  PERMISSION_MODES,
  type PermissionMode,
  type PersonRef,
  PLAN_STATUSES,
  type PlanStatus,
  RUN_KINDS,
  RUN_MODES,
  RUN_STATUSES,
  type RunAgent,
  type RunBudget,
  type RunFileChanges,
  type RunKind,
  type RunMode,
  type RunModel,
  type RunSandbox,
  type RunStatus,
  type RunTurnEnded,
  type RunUsage,
} from '../lib/run-types.js';
import type { RunFixesCheck } from '../lib/check-fix.js';
import { EFFORTS, type Effort } from '../lib/effort.js';
import type { RunRouting } from '../../model-providers/lib/model-routing.js';

const list = (values: readonly string[]) => values.map((value) => `'${value}'`).join(', ');

/**
 * One agent working for one person, on a chat message or a task (contracts/agent-runs.md).
 * The runner drives it; the API records it from the runner's events.
 */
/** A folder a run may change, and the share root it is in. */
export interface RunWriteScope {
  rootId: string;
  /** A workspace path: `/General/Company`. */
  path: string;
  /**
   * True when `path` is one file, the only one the run may change: a fix run's
   * (contracts/agent-runs.md, "Fix with agent"). Its node, so one fix at a time per file holds.
   */
  file?: boolean;
  nodeId?: string;
}

@Entity({ name: 'runs' })
@Index(['workspaceId', 'createdAt'])
@Index(['chatId', 'createdAt'])
@Index(['workspaceId', 'taskId'])
// Partial indexes for the run-events leader's sweeps, created by a migration:
@Index('idx_runs_queued_created_at', { synchronize: false })
@Index('idx_runs_stopped_updated_at', { synchronize: false })
@Index('idx_runs_ended_hook_next_at', { synchronize: false })
// A routine's runs, for its daily limit, "still running" and the loop guard (created by a migration).
@Index('idx_runs_routine_id_created_at', { synchronize: false })
// A remote runner's runs, for its work poll and the runners' sweeps (created by a migration).
@Index('idx_runs_runner_id_status', { synchronize: false })
// The active fix runs by the file they may change: one at a time per file (created by a migration).
@Index('idx_runs_fix_node_active', { synchronize: false })
// A tree of runs started by runs (contracts/agent-swarms.md): by its top lead, and by the swarm a helper belongs to (created by a migration).
@Index('idx_runs_root_run_id', { synchronize: false })
@Index('idx_runs_swarm_id', { synchronize: false })
@Index('idx_runs_parent_run_id', { synchronize: false })
@Check(`"kind" IN (${list(RUN_KINDS)})`)
@Check(`"status" IN (${list(RUN_STATUSES)})`)
@Check(`"mode" IN (${list(RUN_MODES)})`)
@Check(`"effort" IN (${list(EFFORTS)})`)
@Check(`"plan_status" IN (${list(PLAN_STATUSES)})`)
@Check(`"permission_mode" IN (${list(PERMISSION_MODES)})`)
export class Run {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  kind: RunKind;

  /** The readable task ID (`MKT-12`) for task runs. Tasks live in files, so there is no foreign key. */
  @Column({ type: 'text', nullable: true })
  taskId: string | null;

  @Column({ type: 'jsonb' })
  agent: RunAgent;

  @Column({ type: 'jsonb' })
  model: RunModel;

  @Column({ type: 'text', default: 'queued' })
  status: RunStatus;

  @Column({ type: 'jsonb' })
  budget: RunBudget;

  /** Ask before changes, Accept edits, Auto or Full access, on top of the workspace's tool rules. */
  @Column({ type: 'text', default: 'auto' })
  mode: RunMode;

  /** How hard the person asked the agent to work (contracts/model-routing.md, "Effort"). */
  @Column({ type: 'text', default: 'medium' })
  effort: Effort;

  /**
   * Auto's routing table (contracts/model-routing.md, "The routing table"), without keys; null for a
   * run on one model. `model` is then the table's default.
   */
  @Column({ type: 'jsonb', nullable: true })
  routing: RunRouting | null;

  /**
   * Plan first (contracts/agent-runs.md, "Plan first"): `planning` until a person approves the
   * run's plan, then `approved`; null for a run that doesn't plan first. While planning, every
   * change tool is Off; `mode` is the mode the run works in once its plan is approved.
   */
  @Column({ type: 'text', nullable: true })
  planStatus: PlanStatus | null;

  /**
   * The Ask permission mode (contracts/agent-runs.md, "Ask"): `ask`, every tool that changes
   * something asks for this run, on top of `mode`; null for a run without it. With plan first, it
   * applies once the plan is approved.
   */
  @Column({ type: 'text', nullable: true })
  permissionMode: PermissionMode | null;

  // Written as Postgres prints it (keys sorted), so migration:generate sees no change.
  @Column({ type: 'jsonb', default: () => `'{"costCents": 0, "inputTokens": 0, "outputTokens": 0}'` })
  usage: RunUsage;

  /** Where a coding agent runs. Null for the built-in agent on the server's own runner. */
  @Column({ type: 'jsonb', nullable: true })
  sandbox: RunSandbox | null;

  /**
   * The remote runner the run was sent to (`where: "runner:<id>"`, contracts/remote-runners.md), or
   * null for the deployment's runners. Its runs never go on `otterflo:runs`.
   */
  @Column({ type: 'uuid', nullable: true })
  runnerId: string | null;
  @ManyToOne(() => Runner, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'runner_id' })
  runner?: Relation<Runner>;

  /**
   * The one folder the run may change, or null for no such limit: onboarding's company knowledge
   * run (contracts/onboarding.md), or the one file a fix run may change (`file`, contracts/agent-runs.md,
   * "Fix with agent"). Its storage token writes `rootId` only, and the MCP server keeps its writes
   * under `path` (or to it, for a file) and its task, routine and web tools Off.
   */
  @Column({ type: 'jsonb', nullable: true })
  writeScope: RunWriteScope | null;

  /** What to do, in plain words: the chat message, or the task as the tasks backend wrote it. */
  @Column({ type: 'text' })
  instruction: string;

  /** Set when the run ends. */
  @Column({ type: 'text', nullable: true })
  summary: string | null;

  /** Set when the run failed. */
  @Column({ type: 'text', nullable: true })
  error: string | null;

  /** Workspace paths the agent changed. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  changedFiles: string[];

  /** Workspace paths someone else saved during the run, so the agent's version was not saved. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  conflicts: string[];

  /**
   * What the run changed in each file, with lines added and removed, counted from the files'
   * versions once the run ended. Null until then, and for runs that changed nothing.
   */
  @Column({ type: 'jsonb', nullable: true })
  fileChanges: RunFileChanges | null;

  /** When the person the run acts for marked its changes reviewed ("done") in their Inbox. */
  @Column({ type: 'timestamptz', nullable: true })
  reviewDoneAt: Date | null;

  /** The person who asked the run to stop. */
  @Column({ type: 'jsonb', nullable: true })
  stoppedBy: PersonRef | null;

  /** The last event number (`seq`) stored for this run. */
  @Column({ type: 'integer', default: 0 })
  lastSeq: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  startedAt: Date | null;

  /** When the run's last event (`run.finished` or `run.failed`) was stored. */
  @Column({ type: 'timestamptz', nullable: true })
  finishedAt: Date | null;

  /** When the run-ended listeners were called; null until they have been. */
  @Column({ type: 'timestamptz', nullable: true })
  endedHookAt: Date | null;

  /** How many times the run-ended listeners failed; they are called again until they succeed. */
  @Column({ type: 'integer', default: 0 })
  endedHookAttempts: number;

  /** When the run-ended listeners are called again after a failure. */
  @Column({ type: 'timestamptz', nullable: true })
  endedHookNextAt: Date | null;

  /**
   * When a runner first read the run's context while it was queued. From then on a stop
   * goes to the runner, which ends the run, instead of ending it at once.
   */
  @Column({ type: 'timestamptz', nullable: true })
  claimedAt: Date | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  /**
   * The routine that started the run, and its firing (contracts/routines.md). No foreign
   * keys: a run keeps them after the routine is deleted, so its changes still fire nothing.
   */
  @Column({ type: 'uuid', nullable: true })
  routineId: string | null;

  @Column({ type: 'uuid', nullable: true })
  firingId: string | null;

  /**
   * A task run a person started with "Fix the failing check": the pull request and the check the
   * API checked on GitHub (contracts/github.md, "Fixing a failed check"). Secrets meant for fixing
   * failed checks reach it, as they reach a routine's `check.failed` run.
   */
  @Column({ type: 'jsonb', nullable: true })
  fixesCheck: RunFixesCheck | null;

  /**
   * Created while the workspace's `agentPosts` was on: the agent talks to people with
   * post_message, and its events are its session (contracts/agent-runs.md, "Posts and the session").
   */
  @Column({ type: 'boolean', default: false })
  posts: boolean;

  /**
   * A chat run its person let reach their My files (contracts/product-api.md, "Runs and My files"):
   * a file from it attached, or "Use My files". Its storage tokens then name their My files, read-only.
   */
  @Column({ type: 'boolean', default: false })
  myFiles: boolean;

  /** How many times the run posted with post_message: at most 20. */
  @Column({ type: 'integer', default: 0 })
  postCount: number;

  /**
   * The session whose sandbox the run works in (contracts/agent-runs.md, "Sessions"), or null: a
   * run sent to a remote runner, or from before sessions. No foreign key: sessions are kept ended.
   */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  sessionId: string | null;

  /**
   * The run that started this one with `start_helpers` (contracts/agent-swarms.md, "Run"), or null:
   * a top-level run, or a local agent's helper. No foreign keys on these four: a tree's rows outlive
   * nothing, and the swarm's own rows say who belongs where.
   */
  @Column({ type: 'uuid', nullable: true })
  parentRunId: string | null;

  /** The tree's top lead, or null for a top-level run and a local agent's helper. */
  @Column({ type: 'uuid', nullable: true })
  rootRunId: string | null;

  /** 0 for a top-level run, 1 for a helper, 2 for a helper's helper. */
  @Column({ type: 'integer', default: 0 })
  depth: number;

  /** The swarm a helper belongs to; null otherwise. The swarm a run leads is found by `swarms.lead_run_id`. */
  @Column({ type: 'uuid', nullable: true })
  swarmId: string | null;

  /**
   * When a lead waiting for its helpers was last woken (queued again), or null: a woken run's
   * "queued too long" counts from then, not from its creation.
   */
  @Column({ type: 'timestamptz', nullable: true })
  wokenAt: Date | null;

  /**
   * The runner's last `turn-ended` for this run and what the API answered (contracts/agent-swarms.md,
   * "Runner protocol"), so a repeat of the same turn gets the same answer. Null until the first.
   */
  @Column({ type: 'jsonb', nullable: true })
  turnEnded: RunTurnEnded | null;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'uuid', nullable: true })
  chatId: string | null;
  @ManyToOne(() => Chat, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'chat_id' })
  chat?: Relation<Chat>;

  /** The chat message that started the run. */
  @Column({ type: 'uuid', nullable: true })
  messageId: string | null;
  @ManyToOne(() => ChatMessage, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'message_id' })
  message?: Relation<ChatMessage>;

  /** The person the run acts for. Their access is the ceiling for the agent's. */
  @Index()
  @Column({ type: 'uuid' })
  startedBy: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'started_by' })
  starter?: Relation<User>;
}
