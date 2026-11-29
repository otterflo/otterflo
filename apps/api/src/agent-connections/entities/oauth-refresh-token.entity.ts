import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { Session } from '../../auth/entities/session.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { AgentConnection } from './agent-connection.entity.js';
import { OAuthClient } from './oauth-client.entity.js';

/**
 * Better Auth OAuth provider `oauthRefreshToken`, stored hashed. Rotated on every use; a rotated
 * one used again after `refreshTokenReuseInterval` ends every grant of its client for its person.
 * `referenceId` is the grant's connection, so deleting the connection deletes its refresh tokens.
 */
@Entity({ name: 'oauth_refresh_tokens' })
export class OAuthRefreshToken {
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
  @Column({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  /** The connection (contracts/agents-anywhere.md, "Tokens"). */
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

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @Column({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  revoked: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  rotatedAt: Date | null;

  @Column({ type: 'text', nullable: true })
  rotationReplayResponse: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  rotationReplayExpiresAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  authTime: Date | null;

  @Column({ type: 'jsonb', nullable: true })
  confirmation: Record<string, unknown> | null;

  @Column({ type: 'jsonb' })
  scopes: string[];
}
