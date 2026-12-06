import { CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Run } from '../../runs/entities/run.entity.js';

/**
 * The audience and column levels a run's call to `query_source` or `describe_source` ran with,
 * recorded before the call runs (contracts/chat-sharing.md, "Hidden parts"). A chat's reader whose
 * levels now aren't at least as open gets the run's steps on that source, and what followed, hidden.
 */
@Entity({ name: 'run_source_calls' })
// A database's runs, newest first, for the Plugins activity's Lately (contracts/plugins.md, "Activity").
@Index('idx_run_source_calls_source_id_created_at', ['sourceId', 'createdAt'])
export class RunSourceCall {
  @PrimaryColumn({ type: 'uuid' })
  runId: string;
  @ManyToOne(() => Run, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'run_id' })
  run?: Relation<Run>;

  /** No foreign key: a source deleted since still counts, as one nobody may see. */
  @PrimaryColumn({ type: 'uuid' })
  sourceId: string;

  /** The audience's id, or `default` for the default audience. */
  @PrimaryColumn({ type: 'text' })
  audienceKey: string;

  /** The level set it ran with (`source_level_sets`). */
  @PrimaryColumn({ type: 'text' })
  levelsId: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
