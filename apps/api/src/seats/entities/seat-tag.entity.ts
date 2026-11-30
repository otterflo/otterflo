import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';

/**
 * A person's editor tag on a self-hosted server (contracts/plans-and-billing.md, "Counting
 * editors"): `server-person:` and 32 random base64url characters, the same across this server's
 * workspaces and unknown anywhere else. Kept, not derived from a secret, so it never changes when
 * keys rotate (as plugin owner tags are). Hosted sends `user:<id>` instead and keeps none.
 */
@Entity({ name: 'seat_tags' })
@Index('uq_seat_tags_tag', ['tag'], { unique: true })
export class SeatTag {
  @PrimaryColumn({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  @Column({ type: 'text' })
  tag: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
