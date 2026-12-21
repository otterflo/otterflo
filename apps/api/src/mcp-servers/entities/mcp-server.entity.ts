import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import type { OAuthSetup } from '../lib/oauth.js';
import type { ServerAuth, ServerSharing, ServerStatus } from '../lib/servers.js';

/**
 * A custom plugin: a remote MCP server a workspace added by its address (contracts: custom
 * plugins). `oauth` keeps how it signs people in, never a secret; a client secret is sealed in
 * `oauthClientSecretSealed`. The checks and the unique name index are in the migration.
 */
@Entity({ name: 'mcp_servers' })
@Index('uq_mcp_servers_name', { synchronize: false })
export class McpServer {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'text' })
  name: string;

  @Column({ type: 'text' })
  url: string;

  @Column({ type: 'text' })
  auth: ServerAuth;

  /** The header a key goes in (`Authorization` unless the server wants another); null without a key. */
  @Column({ type: 'text', nullable: true })
  keyHeader: string | null;

  @Column({ type: 'text' })
  sharing: ServerSharing;

  /** `only_me`: whose it is. */
  @Column({ type: 'uuid', nullable: true })
  ownerUserId: string | null;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'owner_user_id' })
  owner?: Relation<User>;

  @Column({ type: 'text', default: 'active' })
  status: ServerStatus;

  @Column({ type: 'jsonb', nullable: true })
  oauth: OAuthSetup | null;

  @Column({ type: 'text', nullable: true })
  oauthClientSecretSealed: string | null;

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

  /** Who approved or declined a member's server, when the workspace allows only approved plugins. */
  @Column({ type: 'uuid', nullable: true })
  decidedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'decided_by' })
  decider?: Relation<User>;

  @Column({ type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  toolsRefreshedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
