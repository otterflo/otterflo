import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';

/**
 * Better Auth OAuth provider `oauthClient`: an agent that signs in to the MCP server
 * (contracts/agents-anywhere.md, "Registering a client"). Made by the Otterflo app for one person
 * (`userId` set, `metadata.madeBy: "desktop"`), found from a Client ID Metadata Document
 * (`clientDiscoveryId: "cimd"`), or registered by the agent itself. Public clients only: no secret.
 * Better Auth writes every column; the types are the ones its own schema generator gives Postgres.
 */
@Entity({ name: 'oauth_clients' })
export class OAuthClient {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text', unique: true })
  clientId: string;

  @Column({ type: 'text', nullable: true })
  clientSecret: string | null;

  /** `cimd` for a client found from its metadata document; null otherwise. */
  @Column({ type: 'text', nullable: true })
  clientDiscoveryId: string | null;

  @Column({ type: 'boolean', nullable: true })
  disabled: boolean | null;

  @Column({ type: 'boolean', nullable: true })
  skipConsent: boolean | null;

  @Column({ type: 'boolean', nullable: true })
  enableEndSession: boolean | null;

  @Column({ type: 'text', nullable: true })
  subjectType: string | null;

  @Column({ type: 'jsonb', nullable: true })
  scopes: string[] | null;

  @Column({ type: 'jsonb', nullable: true })
  clientCredentialsScopes: string[] | null;

  /** The person an app-made client belongs to; null for a client an agent registered. */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  userId: string | null;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  @Column({ type: 'timestamptz', nullable: true })
  createdAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  updatedAt: Date | null;

  /** `client_name`: the agent's own claim, except for an app-made client. */
  @Column({ type: 'text', nullable: true })
  name: string | null;

  @Column({ type: 'text', nullable: true })
  uri: string | null;

  @Column({ type: 'text', nullable: true })
  icon: string | null;

  @Column({ type: 'jsonb', nullable: true })
  contacts: string[] | null;

  @Column({ type: 'text', nullable: true })
  tos: string | null;

  @Column({ type: 'text', nullable: true })
  policy: string | null;

  @Column({ type: 'text', nullable: true })
  softwareId: string | null;

  @Column({ type: 'text', nullable: true })
  softwareVersion: string | null;

  @Column({ type: 'text', nullable: true })
  softwareStatement: string | null;

  @Column({ type: 'jsonb' })
  redirectUris: string[];

  @Column({ type: 'jsonb', nullable: true })
  postLogoutRedirectUris: string[] | null;

  @Column({ type: 'text', nullable: true })
  backchannelLogoutUri: string | null;

  @Column({ type: 'boolean', nullable: true })
  backchannelLogoutSessionRequired: boolean | null;

  @Column({ type: 'text', nullable: true })
  tokenEndpointAuthMethod: string | null;

  @Column({ type: 'text', nullable: true })
  applicationType: string | null;

  @Column({ type: 'text', nullable: true })
  jwks: string | null;

  @Column({ type: 'text', nullable: true })
  jwksUri: string | null;

  @Column({ type: 'jsonb', nullable: true })
  grantTypes: string[] | null;

  @Column({ type: 'jsonb', nullable: true })
  responseTypes: string[] | null;

  /** Better Auth `requirePKCE`. */
  @Column({ name: 'require_pkce', type: 'boolean', nullable: true })
  requirePkce: boolean | null;

  @Column({ type: 'boolean', nullable: true })
  dpopBoundAccessTokens: boolean | null;

  /** Better Auth's client owner reference (`clientReference`), which Otterflo doesn't use. */
  @Column({ type: 'text', nullable: true })
  referenceId: string | null;

  /** An app-made client's `{ agent, device, workspaceId, madeBy: "desktop" }`. */
  @Column({ type: 'jsonb', nullable: true })
  metadata: Record<string, unknown> | null;
}
