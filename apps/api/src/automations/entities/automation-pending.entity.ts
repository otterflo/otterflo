import { Column, Entity, Index, JoinColumn, OneToOne, PrimaryColumn, type Relation } from 'typeorm';
import type { FiringChange } from '../lib/automation-types.js';
import { Automation } from './automation.entity.js';

/**
 * An automation's open debounce window (contracts/automations.md, "Event"): the changes that
 * matched since it opened. The scheduler closes it at `fireAt`, in one firing.
 */
@Entity({ name: 'automation_pending' })
export class AutomationPending {
  @PrimaryColumn({ type: 'uuid' })
  automationId: string;
  @OneToOne(() => Automation, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'automation_id' })
  automation?: Relation<Automation>;

  /** The trigger of the first change. */
  @Column({ type: 'text' })
  triggerId: string;

  @Column({ type: 'timestamptz' })
  openedAt: Date;

  @Index()
  @Column({ type: 'timestamptz' })
  fireAt: Date;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  changes: FiringChange[];

  @Column({ type: 'integer', default: 0 })
  total: number;
}
