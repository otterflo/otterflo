import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';

export const LINK_REQUEST_STATUSES = ['pending', 'linked', 'failed', 'expired', 'canceled'] as const;
export type LinkRequestStatus = (typeof LINK_REQUEST_STATUSES)[number];

const among = (column: string, values: readonly string[]) => `"${column}" IN (${values.map((value) => `'${value}'`).join(', ')})`;

/**
 * A server admin linking the server by signing in at app.otterflo.com and coming back
 * (contracts/cloud-services.md, "Sign-in and return"). `state_hash` is the SHA-256 of the
 * return's state, the only authority on the return; the PKCE verifier is sealed.
 */
@Entity({ name: 'cloud_link_requests' })
@Check('chk_cloud_link_requests_status', among('status', LINK_REQUEST_STATUSES))
export class CloudLinkRequest {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('idx_cloud_link_requests_user_id')
  @Column({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  @Index('uq_cloud_link_requests_state_hash', { unique: true })
  @Column({ type: 'text' })
  stateHash: string;

  @Column({ type: 'text' })
  verifierSealed: string;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  services: string[];

  @Column({ type: 'text', default: 'pending' })
  status: LinkRequestStatus;

  @Column({ type: 'text', nullable: true })
  reason: string | null;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  finishedAt: Date | null;
}
