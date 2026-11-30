import { Column, Entity, Index, JoinColumn, OneToOne, PrimaryColumn, type Relation } from 'typeorm';
import type { FiringChange } from '../lib/routine-types.js';
import { Routine } from './routine.entity.js';

/**
 * A routine's open debounce window (contracts/routines.md, "Event"): the changes that
 * matched since it opened. The scheduler closes it at `fireAt`, in one firing.
 */
@Entity({ name: 'routine_pending' })
export class RoutinePending {
  @PrimaryColumn({ type: 'uuid' })
  routineId: string;
  @OneToOne(() => Routine, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'routine_id' })
  routine?: Relation<Routine>;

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
