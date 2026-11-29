import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Better Auth OAuth provider `oauthResource`: a protected resource tokens are issued for
 * (RFC 8707). One for `<API_PUBLIC_URL>/mcp` and one per workspace, `<API_PUBLIC_URL>/mcp/w/<id>`
 * (contracts/agents-anywhere.md, "The server's addresses"). An address without a row is
 * `invalid_target`.
 */
@Entity({ name: 'oauth_resources' })
export class OAuthResource {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** The resource's address, as clients send it in `resource`. */
  @Column({ type: 'text', unique: true })
  identifier: string;

  @Column({ type: 'text' })
  name: string;

  @Column({ type: 'integer', nullable: true })
  accessTokenTtl: number | null;

  @Column({ type: 'integer', nullable: true })
  refreshTokenTtl: number | null;

  @Column({ type: 'text', nullable: true })
  signingAlgorithm: string | null;

  @Column({ type: 'text', nullable: true })
  signingKeyId: string | null;

  @Column({ type: 'jsonb', nullable: true })
  allowedScopes: string[] | null;

  @Column({ type: 'jsonb', nullable: true })
  customClaims: Record<string, unknown> | null;

  @Column({ type: 'boolean', nullable: true })
  dpopBoundAccessTokensRequired: boolean | null;

  @Column({ type: 'boolean', nullable: true })
  disabled: boolean | null;

  @Column({ type: 'timestamptz', nullable: true })
  createdAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  updatedAt: Date | null;

  @Column({ type: 'integer', nullable: true })
  policyVersion: number | null;

  @Column({ type: 'jsonb', nullable: true })
  metadata: Record<string, unknown> | null;
}
