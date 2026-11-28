import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { SESSION_END_REASONS, SESSION_KINDS, SESSION_STATES, type SessionEndReason, type SessionKind, type SessionState } from '../lib/session-types.js';

const list = (values: readonly string[]) => values.map((value) => `'${value}'`).join(', ');

/**
 * A session (contracts/agent-runs.md, "Sessions"): a chat or a task plus its person, whose runs
 * share one sandbox. The API finds or makes it as it creates a run; the runner holds the sandbox
 * and reports its state. The table is `agent_sessions`: `sessions` is Better Auth's sign-in table.
 * No foreign keys to chats or runs: a session outlives neither, but the API ends it itself (so the
 * runner hears of it) before it goes.
 */
@Entity({ name: 'agent_sessions' })
// One live session per key (created by the migration: a partial unique index).
@Index('uq_agent_sessions_key_live', { synchronize: false })
// A chat's sessions, a task's, and the sweep's live ones.
@Index(['chatId'])
@Index(['workspaceId', 'taskId'])
@Check(`"kind" IN (${list(SESSION_KINDS)})`)
@Check(`"state" IN (${list(SESSION_STATES)})`)
@Check(`"end_reason" IS NULL OR "end_reason" IN (${list(SESSION_END_REASONS)})`)
export class AgentSession {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'text' })
  kind: SessionKind;

  /** `chat:<chatId>:<userId>` or `task:<workspaceId>:<taskId>:<userId>`. */
  @Column({ type: 'text' })
  key: string;

  @Column({ type: 'uuid', nullable: true })
  chatId: string | null;

  /** The readable task ID (`MKT-12`). */
  @Column({ type: 'text', nullable: true })
  taskId: string | null;

  /** The person its runs act for. */
  @Column({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  /** The agent of its last run: `{ id, name }`. */
  @Column({ type: 'jsonb' })
  agent: { id: string; name: string };

  /** The workspace folder its sandbox holds a copy of (a task run's folder), and its share root. */
  @Column({ type: 'text', nullable: true })
  folder: string | null;

  @Column({ type: 'uuid', nullable: true })
  rootId: string | null;

  @Column({ type: 'text', default: 'resuming' })
  state: SessionState;

  /** The sandbox the runner last said it has. */
  @Column({ type: 'text', nullable: true })
  sandboxId: string | null;

  @Column({ type: 'uuid', nullable: true })
  lastRunId: string | null;

  /** When a run last started or ended in it. */
  @Column({ type: 'timestamptz', default: () => 'now()' })
  lastUsedAt: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  endedAt: Date | null;

  @Column({ type: 'text', nullable: true })
  endReason: SessionEndReason | null;
}
