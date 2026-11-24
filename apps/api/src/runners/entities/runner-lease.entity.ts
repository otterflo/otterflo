import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Run } from '../../runs/entities/run.entity.js';
import { Runner } from './runner.entity.js';

/**
 * A run's lease (contracts/remote-runners.md, "Tokens"): minted once, when a remote runner claims
 * the run, and kept as its SHA-256 only. It opens that run's calls, and nothing else.
 */
@Entity({ name: 'runner_leases' })
export class RunnerLease {
  @PrimaryColumn({ type: 'uuid' })
  runId: string;
  @ManyToOne(() => Run, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'run_id' })
  run?: Relation<Run>;

  @Index()
  @Column({ type: 'uuid' })
  runnerId: string;
  @ManyToOne(() => Runner, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'runner_id' })
  runner?: Relation<Runner>;

  /** SHA-256 of the lease, in hex. */
  @Column({ type: 'text', unique: true })
  tokenHash: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
