import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { PluginAccount } from './plugin-account.entity.js';

/** `refused`: an Off rule refused the call, and nothing reached the account (contracts/plugins.md, "Actions"). */
export const CALL_OUTCOMES = ['running', 'ran', 'allowed', 'waiting', 'denied', 'expired', 'failed', 'canceled', 'refused'] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

const among = (column: string, values: readonly string[]) => `"${column}" IN (${values.map((value) => `'${value}'`).join(', ')})`;

/**
 * One call an agent made with an account (contracts/plugins.md, "Actions"): W122's Recent agent
 * actions and the audit trail. Never its input or its output. Kept 90 days.
 */
@Entity({ name: 'plugin_calls' })
@Check(among('outcome', CALL_OUTCOMES))
@Index('idx_plugin_calls_account_id_created_at', { synchronize: false })
@Index('idx_plugin_calls_workspace_id_created_at', { synchronize: false })
@Index('idx_plugin_calls_approval_id', { synchronize: false })
@Index('idx_plugin_calls_routine_id', { synchronize: false })
@Index('idx_plugin_calls_mcp_server_id_created_at', { synchronize: false })
export class PluginCall {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'uuid', nullable: true })
  accountId: string | null;
  @ManyToOne(() => PluginAccount, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'account_id' })
  account?: Relation<PluginAccount>;

  /** A custom plugin's call (its tool): the server, while it exists. `accountHandle` keeps its name. */
  @Column({ type: 'uuid', nullable: true })
  mcpServerId: string | null;

  @Column({ type: 'text' })
  accountHandle: string;

  @Column({ type: 'text' })
  provider: string;

  @Column({ type: 'uuid', nullable: true })
  runId: string | null;

  @Column({ type: 'uuid', nullable: true })
  routineId: string | null;

  @Column({ type: 'text', nullable: true })
  taskId: string | null;

  @Column({ type: 'uuid', nullable: true })
  chatId: string | null;

  /** The person the call acted for. */
  @Column({ type: 'uuid' })
  userId: string;

  @Column({ type: 'jsonb' })
  agent: { id: string; name: string };

  @Column({ type: 'text' })
  api: string;

  @Column({ type: 'text' })
  ability: string;

  @Column({ type: 'boolean' })
  writes: boolean;

  @Column({ type: 'integer', default: 1 })
  items: number;

  @Column({ type: 'text' })
  summary: string;

  @Column({ type: 'text' })
  outcome: CallOutcome;

  @Column({ type: 'uuid', nullable: true })
  approvalId: string | null;

  @Column({ type: 'uuid', nullable: true })
  decidedBy: string | null;

  @Column({ type: 'integer', default: 0 })
  credits: number;

  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  costCents: string;

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  requestIds: string[];

  @Column({ type: 'text', nullable: true })
  errorCode: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  finishedAt: Date | null;
}
