import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Run } from '../../runs/entities/run.entity.js';

/**
 * What a run listed and materialized, and the names it gave them (contracts/skills.md, "The
 * list"): a step's skill name maps back to its skill through this, and the eval reads it.
 */
@Entity({ name: 'run_skills' })
export class RunSkill {
  @PrimaryColumn({ type: 'uuid' })
  runId: string;
  @ManyToOne(() => Run, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'run_id' })
  run?: Relation<Run>;

  @PrimaryColumn({ type: 'uuid' })
  skillId: string;

  /** The name the run gave it: its folder in the agent's skills folder. */
  @Column({ type: 'text' })
  name: string;

  /** Its folder's path when the run started. */
  @Column({ type: 'text' })
  path: string;

  /** The share root of its folder; null for the workspace's own. */
  @Column({ type: 'uuid', nullable: true })
  rootId: string | null;

  @Column({ type: 'boolean', default: false })
  listed: boolean;

  @Column({ type: 'boolean', default: false })
  materialized: boolean;

  /** A nearer skill of the same name took its name in this run: reached as `<place>/<name>`. */
  @Column({ type: 'uuid', nullable: true })
  shadowedBy: string | null;
}
