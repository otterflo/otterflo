import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

export const ACCOUNT_STATUSES = ['connected', 'needs_reconnect', 'disconnected'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];
export const ACCOUNT_VIAS = ['cloud', 'direct'] as const;
export type AccountVia = (typeof ACCOUNT_VIAS)[number];

const among = (column: string, values: readonly string[]) => `"${column}" IN (${values.map((value) => `'${value}'`).join(', ')})`;

/** A direct mailbox's hosts and usernames (never its passwords). */
export interface AccountMail {
  email: string;
  displayName: string | null;
  imap: { host: string; port: number; security: 'tls' | 'starttls'; username: string | null };
  smtp: { host: string; port: number; security: 'tls' | 'starttls'; username: string | null } | null;
}

/**
 * An app account a workspace's agents can use (contracts/plugins.md, "Accounts"): an account at
 * Otterflo Cloud's connect service (`via: "cloud"`), named there by this row's own id, or an IMAP
 * mailbox on Otterflo's own client (`direct`), its passwords sealed with the secrets' crypto. The
 * id is allocated when connecting starts.
 */
@Entity({ name: 'plugin_accounts' })
@Check(among('via', ACCOUNT_VIAS))
@Check(`("owner_kind" = 'workspace' AND "owner_user_id" IS NULL) OR ("owner_kind" = 'person' AND "owner_user_id" IS NOT NULL)`)
@Check(among('status', ACCOUNT_STATUSES))
@Check(`char_length("name") BETWEEN 1 AND 60`)
/** Names are unique per workspace and provider in any case: `(workspace_id, provider, lower(name))`. */
@Index('uq_plugin_accounts_name', { synchronize: false })
export class PluginAccount {
  @PrimaryColumn({ type: 'uuid' })
  id: string;

  @Index()
  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** The connect service's provider id (`notion`, `imap`, …). */
  @Column({ type: 'text' })
  provider: string;

  @Column({ type: 'text' })
  via: AccountVia;

  @Column({ type: 'text' })
  ownerKind: 'workspace' | 'person';

  @Column({ type: 'uuid', nullable: true })
  ownerUserId: string | null;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'owner_user_id' })
  ownerUser?: Relation<User>;

  /**
   * Its own name, what people call it and agents pick it by: "Sam's LinkedIn", "Acme support inbox"
   * (contracts/plugins.md, "Account names"). One line, 1 to 60 characters.
   */
  @Column({ type: 'text' })
  name: string;

  /** The account at the provider: `hello@acme.example`, `@acme`, `Acme`. */
  @Column({ type: 'text' })
  handle: string;

  @Column({ type: 'text', nullable: true })
  accountKind: string | null;

  @Column({ type: 'text', default: 'connected' })
  status: AccountStatus;

  @Column({ type: 'text', nullable: true })
  statusMessage: string | null;

  /** Only the rules someone set, by ability: `{ send: "allowed" }`. */
  @Column({ type: 'jsonb', default: () => "'{}'" })
  rules: Record<string, string>;

  /** Only the rules someone set for one tool, by the API's id, over its ability's: `{ "hubspot.contacts.update": "ask" }`. */
  @Column({ type: 'jsonb', default: () => "'{}'" })
  apiRules: Record<string, string>;

  @Column({ type: 'jsonb', nullable: true })
  mail: AccountMail | null;

  @Column({ type: 'text', nullable: true })
  passwordSealed: string | null;

  @Column({ type: 'text', nullable: true })
  smtpPasswordSealed: string | null;

  @Column({ type: 'uuid', nullable: true })
  createdBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by' })
  creator?: Relation<User>;

  @Column({ type: 'uuid', nullable: true })
  updatedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'updated_by' })
  updater?: Relation<User>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  connectedAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  lastUsedAt: Date | null;
}
