import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { Member } from '../../members/entities/member.entity.js';
import { Team } from '../../teams/entities/team.entity.js';
import { User } from '../../users/entities/user.entity.js';
import type { InstructionChange } from '../lib/instruction-rules.js';

/**
 * An agent's change to the workspace's or a team's instructions, waiting for an owner or admin
 * (contracts/agents-anywhere.md, "Instructions"): the first answer counts, and it expires after
 * 7 days. It hangs on the asker's membership, so it goes when they leave. `status` stays
 * `pending` past `expiresAt` until something reads it (lib/instruction-rules.ts, `shownStatus`).
 */
@Entity({ name: 'instruction_requests' })
@Check(`"scope" IN ('workspace', 'team')`)
@Check('chk_instruction_requests_team', `("scope" = 'workspace' AND "team_id" IS NULL) OR ("scope" = 'team' AND "team_id" IS NOT NULL)`)
@Check(`"status" IN ('pending', 'deciding', 'approved', 'denied', 'expired')`)
// The workspace's requests, for its owners and admins.
@Index('idx_instruction_requests_workspace_status', ['workspaceId', 'status'])
// A person's own, for their Inbox.
@Index('idx_instruction_requests_asked_by', ['askedBy', 'createdAt'])
export class InstructionRequest {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** With `askedBy`, the asker's membership of the workspace. */
  @Column({ type: 'uuid' })
  workspaceId: string;

  @Column({ type: 'uuid' })
  askedBy: string;
  @ManyToOne(() => Member, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
    { name: 'asked_by', referencedColumnName: 'userId' },
  ])
  membership?: Relation<Member>;

  @Column({ type: 'text' })
  scope: 'workspace' | 'team';

  @Column({ type: 'uuid', nullable: true })
  teamId: string | null;
  @ManyToOne(() => Team, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'team_id' })
  team?: Relation<Team>;

  /** What the agent sent: the whole text, or patches, applied again to the text as it is when approved. */
  @Column({ type: 'jsonb' })
  change: InstructionChange;

  /** The layer's version when asked (a team's: its file's; 0: none yet). */
  @Column({ type: 'integer' })
  baseVersion: number;

  /** The change as lines, from the text then to the text it would make. */
  @Column({ type: 'text' })
  diff: string;

  @Column({ type: 'text' })
  reason: string;

  /** The agent that asked for its person: `{ id, name }`. */
  @Column({ type: 'jsonb', nullable: true })
  agent: { id: string; name: string } | null;

  @Column({ type: 'text', nullable: true })
  device: string | null;

  @Column({ type: 'uuid', nullable: true })
  runId: string | null;

  @Column({ type: 'uuid', nullable: true })
  connectionId: string | null;

  @Column({ type: 'text', default: 'pending' })
  status: 'pending' | 'deciding' | 'approved' | 'denied' | 'expired';

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @Column({ type: 'uuid', nullable: true })
  decidedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'decided_by' })
  decider?: Relation<User>;

  @Column({ type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  /** What the owner or admin said with their answer. */
  @Column({ type: 'text', nullable: true })
  message: string | null;

  /** The version approving it made. */
  @Column({ type: 'integer', nullable: true })
  appliedVersion: number | null;

  /** When the asker marked the outcome done in their Inbox. */
  @Column({ type: 'timestamptz', nullable: true })
  doneAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
