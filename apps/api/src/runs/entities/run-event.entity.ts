import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Run } from './run.entity.js';

/**
 * A run's events (contracts/agent-runs.md, "Events"), numbered per run as the API stores them.
 * Clients replay them with GET /v1/runs/:runId/events?since=<seq>.
 */
@Entity({ name: 'run_events' })
export class RunEvent {
  @PrimaryColumn({ type: 'uuid' })
  runId: string;
  @ManyToOne(() => Run, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'run_id' })
  run?: Relation<Run>;

  /** Numbered per run from 1, in the order the API stored them. */
  @PrimaryColumn({ type: 'integer' })
  seq: number;

  /** An event name, such as `step.started`. */
  @Column({ type: 'text' })
  type: string;

  /** The event's data, without `seq`. */
  @Column({ type: 'jsonb' })
  data: Record<string, unknown>;

  /** The Redis stream entry the event came from, so a redelivered entry is stored once. */
  @Column({ type: 'text', unique: true })
  streamId: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
