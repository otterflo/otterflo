import { Check, Column, Entity, Index, PrimaryColumn } from 'typeorm';
import { SKILL_STATES, type SkillStateValue } from '../lib/skill-types.js';

/**
 * A skill that isn't plainly on (contracts/skills.md, "Discovery and the index"): a person
 * turned it off, or the scan holds its version. Not in the files, so it survives a reindex; it
 * waits 30 days after its skill goes (`goneAt`), for a restore or an undo.
 */
@Entity({ name: 'skill_states' })
@Check(`"state" IN (${SKILL_STATES.map((state) => `'${state}'`).join(', ')})`)
@Index(['workspaceId'])
export class SkillState {
  @PrimaryColumn({ type: 'uuid' })
  skillId: string;

  @Column({ type: 'uuid' })
  workspaceId: string;

  @Column({ type: 'text' })
  state: SkillStateValue;

  /** Who turned it off, or null for the scan. */
  @Column({ type: 'jsonb', nullable: true })
  by: { userId: string | null; name: string } | null;

  @Column({ type: 'text', nullable: true })
  reason: string | null;

  /** For `held`: the SKILL.md version the scan held. */
  @Column({ type: 'integer', nullable: true })
  version: number | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  at: Date;

  @Column({ type: 'timestamptz', nullable: true })
  goneAt: Date | null;
}
