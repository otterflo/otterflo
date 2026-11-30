import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { LOOKUP_STATUSES, type Checks, type LookupError, type LookupStatus } from '../lib/onboarding-types.js';

/**
 * One company lookup (contracts/onboarding.md, "Company lookup"): who asked, the site, how far it
 * got. Its findings are in `company_profiles`, by domain, and are shown only to a signed-in person
 * whose verified address is `email`.
 */
@Entity({ name: 'onboarding_lookups' })
@Check('chk_onboarding_lookups_status', `"status" IN (${LOOKUP_STATUSES.map((status) => `'${status}'`).join(', ')})`)
@Index(['email', 'createdAt'])
@Index(['userId', 'createdAt'])
export class OnboardingLookup {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /**
   * The address it was started for, lower case: only its verified owner sees the findings. Null
   * by the time it is 30 days old (RetentionService): the lookup is then no one's.
   */
  @Column({ type: 'text', nullable: true })
  email: string | null;

  /** The person who started it signed in, or null when they weren't. */
  @Column({ type: 'uuid', nullable: true })
  userId: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  /** The client address, for the rate limit's record. Null by the time the lookup is 30 days old. */
  @Column({ type: 'text', nullable: true })
  clientIp: string | null;

  @Index()
  @Column({ type: 'text', nullable: true })
  domain: string | null;

  @Column({ type: 'text', nullable: true })
  website: string | null;

  @Column({ type: 'boolean', default: false })
  personal: boolean;

  @Column({ type: 'text' })
  status: LookupStatus;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  checks: Checks;

  @Column({ type: 'integer', default: 0 })
  pagesRead: number;

  /** Its findings came from the day-long cache. */
  @Column({ type: 'boolean', default: false })
  cached: boolean;

  @Column({ type: 'jsonb', nullable: true })
  error: LookupError | null;

  /** The workspace made from it: a lookup makes one. */
  @Column({ type: 'uuid', nullable: true })
  workspaceId: string | null;
  @ManyToOne(() => Workspace, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  finishedAt: Date | null;
}
