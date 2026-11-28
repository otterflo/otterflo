import { Check, Column, Entity, Index, JoinColumn, ManyToOne, OneToOne, PrimaryColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

export const LINK_STATUSES = ['connected', 'key_refused', 'unreachable'] as const;
export type LinkStatus = (typeof LINK_STATUSES)[number];

const among = (column: string, values: readonly string[]) => `"${column}" IN (${values.map((value) => `'${value}'`).join(', ')})`;

/**
 * A workspace's PrimaryAPI key, pasted by an owner on a self-hosted server (contracts/plugins.md,
 * "The key"). The key and PrimaryAPI's webhook signing secret are sealed with the secrets' crypto,
 * bound to the workspace; neither is ever returned or logged.
 */
@Entity({ name: 'plugin_primaryapi_links' })
@Check(among('status', LINK_STATUSES))
export class PrimaryApiLink {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @OneToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'text' })
  keySealed: string;

  @Column({ type: 'text' })
  keyLast4: string;

  @Column({ type: 'uuid', nullable: true })
  addedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'added_by' })
  adder?: Relation<User>;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  addedAt: Date;

  @Column({ type: 'text', nullable: true })
  webhookSecretSealed: string | null;

  @Column({ type: 'text', nullable: true })
  webhookEndpointId: string | null;

  @Index('uq_plugin_primaryapi_links_hook_id', { unique: true })
  @Column({ type: 'text' })
  hookId: string;

  @Column({ type: 'text', default: 'connected' })
  status: LinkStatus;

  @Column({ type: 'timestamptz', nullable: true })
  checkedAt: Date | null;
}
