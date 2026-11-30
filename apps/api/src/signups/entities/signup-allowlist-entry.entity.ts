import { Check, Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import type { AllowedKind } from '../../auth/lib/signup-gate.js';
import { User } from '../../users/entities/user.entity.js';

/**
 * An address or a whole domain that may sign up while SIGNUP_MODE is `invite` (contracts/product-api.md,
 * "Sign-ups"), kept by server admins beside SIGNUP_ALLOWED_EMAILS and SIGNUP_ALLOWED_DOMAINS. Each API
 * instance reads the table into its sign-up gate (auth/lib/signup-gate.ts).
 */
@Entity({ name: 'signup_allowlist' })
@Check(`"kind" IN ('email', 'domain')`)
export class SignupAllowlistEntry {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  kind: AllowedKind;

  /** Lower case: `alex@acme.example`, or `acme.example` for the whole domain. */
  @Column({ type: 'text', unique: true })
  value: string;

  /** Why it is there, as the admin wrote it: "SalesRevv's team". */
  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ type: 'uuid', nullable: true })
  addedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'added_by' })
  adder?: Relation<User>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
