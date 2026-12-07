import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, Unique, UpdateDateColumn } from 'typeorm';
import { RUN_MODES, type RunMode, type RunModel } from '../../runs/lib/run-types.js';
import {
  COMBINES,
  type Combine,
  HELPER_STATES,
  type HelperResult,
  type HelperScope,
  type HelperSlice,
  type HelperSpent,
  type HelperState,
  type HelperStoppedBy,
} from '../lib/swarm-types.js';
import type { HelperPlan } from '../lib/plans.js';
import { Swarm } from './swarm.entity.js';

const list = (values: readonly string[]) => values.map((value) => `'${value}'`).join(', ');

/**
 * One helper task of a swarm (contracts/agent-swarms.md, "What the API keeps"): what it was given,
 * its state, its runs (the first, then retries and follow-ups), and its result once it ended.
 */
@Entity({ name: 'swarm_helpers' })
@Unique(['swarmId', 'taskId'])
// A helper by its newest run, for the run-ended hook (created by a migration: partial).
@Index('idx_swarm_helpers_run_id', { synchronize: false })
@Index(['swarmId', 'position'])
@Check(`"state" IN (${list(HELPER_STATES)})`)
@Check(`"combine" IN (${list(COMBINES)})`)
@Check(`"mode" IN (${list(RUN_MODES)})`)
export class SwarmHelper {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  swarmId: string;
  @ManyToOne(() => Swarm, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'swarm_id' })
  swarm?: Relation<Swarm>;

  @Column({ type: 'uuid' })
  workspaceId: string;

  /** The helper task's ID (`DEV-13`): the helper's handle, unique in the workspace. */
  @Column({ type: 'text' })
  taskId: string;

  /** The task's title when it was made. */
  @Column({ type: 'text' })
  title: string;

  /** The task file's path when it was made. */
  @Column({ type: 'text' })
  taskPath: string;

  /** The team the task is in. */
  @Column({ type: 'uuid', nullable: true })
  teamId: string | null;

  /** The folder the helper's task works in (its project or team folder): its scope is inside it. */
  @Column({ type: 'text' })
  folder: string;

  @Column({ type: 'jsonb' })
  scope: HelperScope;

  @Column({ type: 'text' })
  combine: Combine;

  /** Where it runs, as the call asked: `lead`, `auto`, `cloud` or `runner:<id>`. */
  @Column({ type: 'text', default: 'lead' })
  where: string;

  /**
   * On its person's own plan (contracts/agent-swarms.md, "Plans"): its lead's Mac or cloud machine,
   * and who answered the card that started it. Null: it runs on keys, placed by `where`.
   */
  @Column({ type: 'jsonb', nullable: true })
  plan: HelperPlan | null;

  @Column({ type: 'jsonb' })
  agent: { id: string; name: string };

  /** The model the call asked for, or null for the default. */
  @Column({ type: 'jsonb', nullable: true })
  model: RunModel | null;

  @Column({ type: 'text' })
  mode: RunMode;

  /** The part of the lead's budget its current run reserves. */
  @Column({ type: 'jsonb' })
  slice: HelperSlice;

  @Column({ type: 'text', default: 'pending' })
  state: HelperState;

  /** Runs started on its task: the first, then each retry and follow-up. */
  @Column({ type: 'integer', default: 0 })
  attempts: number;

  /** Its runs, oldest first. */
  @Column({ type: 'uuid', array: true, default: () => "'{}'" })
  runIds: string[];

  /** Its newest run, or null while it waits for a place. */
  @Column({ type: 'uuid', nullable: true })
  runId: string | null;

  /** Its place in the start order. */
  @Column({ type: 'integer' })
  position: number;

  /** Lines for its next run after its task's instruction: a retry's instructions, or a follow-up's message. */
  @Column({ type: 'text', nullable: true })
  nextInstruction: string | null;

  /** What it brought back, kept once its run ended. */
  @Column({ type: 'jsonb', nullable: true })
  result: HelperResult | null;

  /** When its lead got its result (a wake, or get_helper_result); null while it is unread. */
  @Column({ type: 'timestamptz', nullable: true })
  resultReadAt: Date | null;

  @Column({ type: 'jsonb', nullable: true })
  stoppedBy: HelperStoppedBy | null;

  /** What its ended runs spent, summed. Written as Postgres prints it (shorter keys first), so migration:generate sees no change. */
  @Column({ type: 'jsonb', default: () => `'{"minutes": 0, "costCents": 0}'` })
  spent: HelperSpent;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  endedAt: Date | null;
}
