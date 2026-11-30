import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Run } from './run.entity.js';

/**
 * What a run's storage tokens are narrowed to (contracts/access-token.md, "Run tokens"), worked
 * out once, when the runner first reads the run's context or asks for its first token: for a chat
 * run in a chat already shared then, the share roots every reader could open; for a task run, the
 * share roots every member of its task's team could open, and the app accounts every member could
 * use. Its tokens hold those of the roots its person can open at each mint (a task run's folder's
 * root always among them).
 */
@Entity({ name: 'run_storage_scopes' })
export class RunStorageScope {
  @PrimaryColumn({ type: 'uuid' })
  runId: string;
  @ManyToOne(() => Run, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'run_id' })
  run?: Relation<Run>;

  /** The chat was shared, or the task's team had members besides the run's person, when the run started. */
  @Column({ type: 'boolean' })
  shared: boolean;

  /** Share root ids; null: no narrowing (a chat only its person read, or readers or team members who open every root). */
  @Column({ type: 'uuid', array: true, nullable: true })
  roots: string[] | null;

  /**
   * A task run's app accounts: those every member of its task's team could use when it started
   * (contracts/plugins.md, "Task runs"). Null for a chat run, and for a task run's row from before
   * the column (worked out at its next plugin call).
   */
  @Column({ type: 'uuid', array: true, nullable: true })
  pluginAccounts: string[] | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
