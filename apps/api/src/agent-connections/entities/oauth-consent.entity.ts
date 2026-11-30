import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { AgentConnection } from './agent-connection.entity.js';
import { OAuthClient } from './oauth-client.entity.js';

/**
 * Better Auth OAuth provider `oauthConsent`: what a person allowed a client, stored per
 * reference: one per connection. Deleting the connection deletes it.
 */
@Entity({ name: 'oauth_consents' })
export class OAuthConsent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'text' })
  clientId: string;
  @ManyToOne(() => OAuthClient, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'client_id', referencedColumnName: 'clientId' })
  client?: Relation<OAuthClient>;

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

  @Column({ type: 'jsonb', nullable: true })
  resources: string[] | null;

  @Column({ type: 'jsonb', nullable: true })
  requestedUserInfoClaims: string[] | null;

  @Column({ type: 'jsonb' })
  scopes: string[];

  @Column({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz' })
  updatedAt: Date;
}
