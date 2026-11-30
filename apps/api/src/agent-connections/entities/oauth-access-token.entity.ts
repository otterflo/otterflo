import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { Session } from '../../auth/entities/session.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { AgentConnection } from './agent-connection.entity.js';
import { OAuthClient } from './oauth-client.entity.js';
import { OAuthRefreshToken } from './oauth-refresh-token.entity.js';

/**
 * Better Auth OAuth provider `oauthAccessToken`: opaque access tokens only. The MCP server's are
 * JWTs (a `resource` is always sent), which are never stored, so this stays empty in practice.
 */
@Entity({ name: 'oauth_access_tokens' })
export class OAuthAccessToken {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text', unique: true })
  token: string;

  @Index()
  @Column({ type: 'text' })
  clientId: string;
  @ManyToOne(() => OAuthClient, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'client_id', referencedColumnName: 'clientId' })
  client?: Relation<OAuthClient>;

  @Index()
  @Column({ type: 'uuid', nullable: true })
  sessionId: string | null;
  @ManyToOne(() => Session, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'session_id' })
  session?: Relation<Session>;

  @Index()
  @Column({ type: 'uuid', nullable: true })
  userId: string | null;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  /** The connection. */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  referenceId: string | null;
  @ManyToOne(() => AgentConnection, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'reference_id' })
  connection?: Relation<AgentConnection>;

  @Index()
  @Column({ type: 'text', nullable: true })
  authorizationCodeId: string | null;

  @Column({ type: 'jsonb', nullable: true })
  resources: string[] | null;

  @Column({ type: 'jsonb', nullable: true })
  requestedUserInfoClaims: string[] | null;

  @Index()
  @Column({ type: 'uuid', nullable: true })
  refreshId: string | null;
  @ManyToOne(() => OAuthRefreshToken, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'refresh_id' })
  refresh?: Relation<OAuthRefreshToken>;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @Column({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  revoked: Date | null;

  @Column({ type: 'jsonb', nullable: true })
  confirmation: Record<string, unknown> | null;

  @Column({ type: 'jsonb' })
  scopes: string[];
}
