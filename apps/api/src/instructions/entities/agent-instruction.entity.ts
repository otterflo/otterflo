import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { Member } from '../../members/entities/member.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * One version of a stored instruction layer (contracts/agents-anywhere.md, "Instructions"): the
 * workspace's "Instructions for every agent", or a person's own. A layer is its newest version;
 * every change, a restore included, adds one. A person's own go when they leave the workspace.
 */
@Entity({ name: 'agent_instructions' })
@Check(`"scope" IN ('workspace', 'personal')`)
@Check('chk_agent_instructions_owner', `("scope" = 'workspace' AND "user_id" IS NULL) OR ("scope" = 'personal' AND "user_id" IS NOT NULL)`)
@Check(`"version" > 0`)
// One row per layer and version (made in the migration: the workspace's layer has no user).
@Index('uq_agent_instructions_layer_version', { synchronize: false })
export class AgentInstruction {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'text' })
  scope: 'workspace' | 'personal';

  /** The person, for their own layer; with `workspaceId`, their membership. */
  @Column({ type: 'uuid', nullable: true })
  userId: string | null;
  @ManyToOne(() => Member, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
    { name: 'user_id', referencedColumnName: 'userId' },
  ])
  membership?: Relation<Member>;

  @Column({ type: 'integer' })
  version: number;

  @Column({ type: 'text' })
  content: string;

  /** One sentence: why it changed. */
  @Column({ type: 'text', nullable: true })
  reason: string | null;

  /** A restore: the version it brought back. */
  @Column({ type: 'integer', nullable: true })
  restoredFrom: number | null;

  /** Who made it: the person (or, for a request, the person who asked), null once deleted. */
  @Column({ type: 'uuid', nullable: true })
  createdBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by' })
  creator?: Relation<User>;

  /** Their name then. */
  @Column({ type: 'text' })
  createdByName: string;

  /** The agent that made it for them: `{ id, name }`. */
  @Column({ type: 'jsonb', nullable: true })
  agent: { id: string; name: string } | null;

  @Column({ type: 'text', nullable: true })
  device: string | null;

  @Column({ type: 'uuid', nullable: true })
  runId: string | null;

  /** The agent connection (contracts/agents-anywhere.md, "Connected agents"). */
  @Column({ type: 'uuid', nullable: true })
  connectionId: string | null;

  /** Who approved it, for a change an owner or admin approved. */
  @Column({ type: 'uuid', nullable: true })
  approvedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'approved_by' })
  approver?: Relation<User>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
