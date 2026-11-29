import { Column, Entity, Index, JoinColumn, OneToOne, PrimaryColumn, type Relation } from 'typeorm';
import type { PendingPluginEvent } from '../lib/routine-types.js';
import { Routine } from './routine.entity.js';

/**
 * A routine's open window of plugin events (contracts/routines.md, "Plugin"): the events its
 * plugin triggers heard since it opened, each once. The scheduler closes it at `fireAt`, checks
 * each event, and makes one firing of those that match.
 */
@Entity({ name: 'routine_plugin_pending' })
export class RoutinePluginPending {
  @PrimaryColumn({ type: 'uuid' })
  routineId: string;
  @OneToOne(() => Routine, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'routine_id' })
  routine?: Relation<Routine>;

  @Column({ type: 'timestamptz' })
  openedAt: Date;

  @Index()
  @Column({ type: 'timestamptz' })
  fireAt: Date;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  events: PendingPluginEvent[];

  @Column({ type: 'integer', default: 0 })
  total: number;
}
