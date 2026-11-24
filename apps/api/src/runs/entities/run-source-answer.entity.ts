import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import type { StepAnswer } from '../lib/source-answers.js';
import { Run } from './run.entity.js';

/**
 * What a chat run's `query_source` or `describe_source` call returned to the agent, masked for the
 * run's person and capped (contracts/agent-runs.md, "Events"). The MCP server records it before it
 * answers the call; the run's `step.finished` for that call takes it into the run's events, and
 * what no step took is deleted when the run ends. Never sent to clients from here.
 */
@Entity({ name: 'run_source_answers' })
@Check(`"tool" IN ('query_source', 'describe_source')`)
@Index(['runId', 'callKey', 'createdAt'])
export class RunSourceAnswer {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  runId: string;
  @ManyToOne(() => Run, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'run_id' })
  run?: Relation<Run>;

  @Column({ type: 'text' })
  tool: string;

  /** The tool and the call's source and SQL or table, hashed (`answerKey`): its step has the same. */
  @Column({ type: 'text' })
  callKey: string;

  /** No foreign key: as `run_source_calls`, a source deleted since still counts. */
  @Column({ type: 'uuid' })
  sourceId: string;

  /** The audience's id, or `default`. */
  @Column({ type: 'text' })
  audienceKey: string;

  /** The level set it ran with (`source_level_sets`). */
  @Column({ type: 'text' })
  levelsId: string;

  @Column({ type: 'jsonb' })
  answer: StepAnswer;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
