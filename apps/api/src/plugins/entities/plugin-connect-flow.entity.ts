import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

export const FLOW_STATUSES = ['pending', 'connected', 'failed', 'canceled', 'expired'] as const;
export type FlowStatus = (typeof FLOW_STATUSES)[number];

const among = (column: string, values: readonly string[]) => `"${column}" IN (${values.map((value) => `'${value}'`).join(', ')})`;

/**
 * One person connecting (or reconnecting) an account through Otterflo Cloud's connect service
 * (contracts/plugins.md, "Connecting an account"). `state_hash` is the SHA-256 of the return
 * address's state, the only authority on the return; the session's address is sealed.
 */
@Entity({ name: 'plugin_connect_flows' })
@Check(among('status', FLOW_STATUSES))
export class PluginConnectFlow {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  @Column({ type: 'text' })
  provider: string;

  @Column({ type: 'text' })
  ownerKind: 'workspace' | 'person';

  /** The account's id: allocated for a new one, the existing one's for a reconnect. */
  @Column({ type: 'uuid' })
  accountId: string;

  @Column({ type: 'boolean', default: false })
  reconnect: boolean;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  usedBy: Array<{ teamId: string; subpath: string | null }>;

  /** The name the person gave the new account; null: the default ("Account names"). */
  @Column({ type: 'text', nullable: true })
  name: string | null;

  /** The connect service's sign-in session. */
  @Index('idx_plugin_connect_flows_session_id')
  @Column({ type: 'text', nullable: true })
  sessionId: string | null;

  @Column({ type: 'text', nullable: true })
  continueUrlSealed: string | null;

  @Index('uq_plugin_connect_flows_state_hash', { unique: true })
  @Column({ type: 'text' })
  stateHash: string;

  @Column({ type: 'text', default: 'pending' })
  status: FlowStatus;

  @Column({ type: 'text', nullable: true })
  errorCode: string | null;

  @Column({ type: 'text', nullable: true })
  errorMessage: string | null;

  /** What a failed session said about the accounts involved: `{ accountId?, handle? }` (W151's endings). */
  @Column({ type: 'jsonb', nullable: true })
  errorDetails: { accountId?: string; handle?: string } | null;

  @Column({ type: 'uuid', nullable: true })
  resultAccountId: string | null;

  @Column({ type: 'boolean', default: false })
  refreshed: boolean;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  finishedAt: Date | null;
}
