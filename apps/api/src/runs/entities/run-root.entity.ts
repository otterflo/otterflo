import { Check, Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Run } from './run.entity.js';

export const RUN_ROOT_KINDS = ['step', 'approval'] as const;
export type RunRootKind = (typeof RUN_ROOT_KINDS)[number];

/**
 * The share roots one of a chat run's steps or approval cards used, recorded as its event is
 * stored (contracts/chat-sharing.md, "Hidden parts"). A reader who can't open one of them gets
 * that part hidden, and the agent's later messages in the run too. Nothing is recorded for a
 * part that used no folder, nor for task runs' steps, whose readers all reach the task's team.
 * Two steps are the API's own: the workspace map (`workspace-map`, seq 0) and what a run's
 * workspace view touched (`workspace-view`, `view.roots`), recorded for task runs too.
 */
@Entity({ name: 'run_roots' })
@Check(`"kind" IN (${RUN_ROOT_KINDS.map((kind) => `'${kind}'`).join(', ')})`)
export class RunRoot {
  @PrimaryColumn({ type: 'uuid' })
  runId: string;
  @ManyToOne(() => Run, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'run_id' })
  run?: Relation<Run>;

  /** The `seq` of its event: `step.started` or `approval.requested`. */
  @PrimaryColumn({ type: 'integer' })
  seq: number;

  @Column({ type: 'text' })
  kind: RunRootKind;

  /** The step's id, or the approval's. */
  @Column({ type: 'text' })
  ref: string;

  /** Share root ids. */
  @Column({ type: 'uuid', array: true })
  roots: string[];

  /**
   * For `query_source` and `describe_source`: the data sources it looked at, as
   * `<sourceId>:<audienceId>` (`:default` for the default audience).
   */
  @Column({ type: 'text', array: true, default: () => "'{}'" })
  sources: string[];
}
