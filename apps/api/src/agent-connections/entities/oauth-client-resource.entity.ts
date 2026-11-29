import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { OAuthClient } from './oauth-client.entity.js';
import { OAuthResource } from './oauth-resource.entity.js';

/**
 * Better Auth OAuth provider `oauthClientResource`: a client linked to a resource. Otterflo sets
 * `enforcePerClientResources: false`, so it is empty: any client may ask for any workspace's
 * address, and the consent page checks the person is in that workspace.
 */
@Entity({ name: 'oauth_client_resources' })
export class OAuthClientResource {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'text' })
  clientId: string;
  @ManyToOne(() => OAuthClient, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'client_id', referencedColumnName: 'clientId' })
  client?: Relation<OAuthClient>;

  /** The resource's `identifier`. */
  @Index()
  @Column({ type: 'text' })
  resourceId: string;
  @ManyToOne(() => OAuthResource, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'resource_id', referencedColumnName: 'identifier' })
  resource?: Relation<OAuthResource>;

  @Column({ type: 'jsonb', nullable: true })
  metadata: Record<string, unknown> | null;

  @Column({ type: 'timestamptz', nullable: true })
  createdAt: Date | null;
}
