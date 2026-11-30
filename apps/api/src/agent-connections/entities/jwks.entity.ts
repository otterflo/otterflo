import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Better Auth JWT plugin `jwks`: the keys that sign agents' access tokens (`/api/auth/jwks`). The
 * private key is stored encrypted with `BETTER_AUTH_SECRET`. Not the storage tokens' keys, which
 * are `signing_key` (`/.well-known/jwks.json`).
 */
@Entity({ name: 'jwks' })
export class Jwks {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  publicKey: string;

  @Column({ type: 'text' })
  privateKey: string;

  @Column({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  expiresAt: Date | null;

  @Column({ type: 'text', nullable: true })
  alg: string | null;

  @Column({ type: 'text', nullable: true })
  crv: string | null;
}
