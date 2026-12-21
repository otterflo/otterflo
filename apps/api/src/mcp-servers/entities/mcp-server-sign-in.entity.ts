import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import type { OAuthSetup } from '../lib/oauth.js';
import { McpServer } from './mcp-server.entity.js';

/**
 * A sign-in to a custom plugin under way: the `state` the browser comes back with and the PKCE
 * verifier (sealed). Once the browser is back, its tokens become a connection.
 */
@Entity({ name: 'mcp_server_sign_ins' })
@Index('uq_mcp_server_sign_ins_state', { synchronize: false })
@Index('idx_mcp_server_sign_ins_valid_until', { synchronize: false })
export class McpServerSignIn {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  state: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'uuid' })
  serverId: string;
  @ManyToOne(() => McpServer, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'server_id' })
  server?: Relation<McpServer>;

  @Column({ type: 'text' })
  url: string;

  @Column({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  @Column({ type: 'text' })
  ownerKind: 'workspace' | 'person';

  @Column({ type: 'jsonb' })
  oauth: OAuthSetup;

  @Column({ type: 'text', nullable: true })
  clientSecretSealed: string | null;

  @Column({ type: 'text' })
  codeVerifierSealed: string;

  @Column({ type: 'text', nullable: true })
  handle: string | null;

  @Column({ type: 'text', default: 'pending' })
  status: 'pending' | 'done' | 'failed' | 'used';

  @Column({ type: 'text', nullable: true })
  error: string | null;

  @Column({ type: 'timestamptz' })
  validUntil: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
