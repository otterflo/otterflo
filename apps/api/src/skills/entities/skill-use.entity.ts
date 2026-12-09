import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { SKILL_USE_VIAS, type SkillUseVia } from '../lib/skill-types.js';

/**
 * One use of a skill by a run (contracts/skills.md, '"Used skill" steps'): "Used 12 times · last
 * 2 days ago" and the skill page's usage history. Kept 13 months. A use outlives its run as a
 * count (`runId` is kept, the run may be gone).
 */
@Entity({ name: 'skill_uses' })
@Check(`"via" IN (${SKILL_USE_VIAS.map((via) => `'${via}'`).join(', ')})`)
@Index(['skillId', 'at'])
@Index(['workspaceId', 'at'])
export class SkillUse {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'uuid' })
  skillId: string;

  @Column({ type: 'uuid', nullable: true })
  runId: string | null;

  /** The run's person. */
  @Column({ type: 'uuid', nullable: true })
  userId: string | null;

  @Column({ type: 'jsonb', nullable: true })
  agent: { id: string; name: string } | null;

  @Column({ type: 'text' })
  via: SkillUseVia;

  /** The step that used it, so one step counts once. */
  @Column({ type: 'text', nullable: true })
  stepId: string | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  at: Date;
}
