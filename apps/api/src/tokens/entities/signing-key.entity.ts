import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/** The public half of an Ed25519 key, as served in the JWK Set. */
export interface Ed25519PublicJwk {
  kty: 'OKP';
  crv: 'Ed25519';
  x: string;
}

/**
 * Ed25519 key pairs that sign storage access tokens (contracts/access-token.md).
 * The private key is encrypted at rest with a key derived from BETTER_AUTH_SECRET.
 * A retired key no longer signs, but stays in the JWK Set until its last token has expired.
 */
@Entity({ name: 'signing_key' })
export class SigningKey {
  /** The `kid`: the key's RFC 7638 JWK thumbprint. */
  @PrimaryColumn({ type: 'text' })
  id: string;

  @Column({ type: 'text', default: 'EdDSA' })
  algorithm: string;

  @Column({ type: 'jsonb' })
  publicKey: Ed25519PublicJwk;

  /** `v1.<iv>.<tag>.<ciphertext>` (base64url): the PKCS #8 private key, AES-256-GCM encrypted. */
  @Column({ type: 'text' })
  privateKey: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  retiredAt: Date | null;
}
