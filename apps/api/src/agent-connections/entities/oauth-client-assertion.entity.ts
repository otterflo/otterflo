import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Better Auth OAuth provider `oauthClientAssertion`: the `jti`s of `private_key_jwt` assertions
 * seen, against replay. Otterflo's clients are public, so it stays empty in practice.
 */
@Entity({ name: 'oauth_client_assertions' })
export class OAuthClientAssertion {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;
}
