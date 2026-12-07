import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { MESSAGE_MODES, type MessageMode } from '../lib/swarm-types.js';
import { SwarmHelper } from './swarm-helper.entity.js';

/**
 * A lead's `message_helper` text waiting for its helper (contracts/agent-swarms.md, "What the API
 * keeps"): given at the end of the helper's current turn (`queue`), or as soon as the runner ended
 * it (`interrupt`). `deliveredAt` is set when `turn-ended` answers it as the next prompt.
 */
@Entity({ name: 'swarm_messages' })
@Index(['helperId', 'createdAt'])
@Check(`"mode" IN (${MESSAGE_MODES.map((mode) => `'${mode}'`).join(', ')})`)
export class SwarmMessage {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  helperId: string;
  @ManyToOne(() => SwarmHelper, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'helper_id' })
  helper?: Relation<SwarmHelper>;

  @Column({ type: 'uuid' })
  swarmId: string;

  @Column({ type: 'text' })
  text: string;

  @Column({ type: 'text', default: 'queue' })
  mode: MessageMode;

  /** Who sent it: the lead run (null for a local agent) and its agent. */
  @Column({ type: 'jsonb' })
  from: { runId: string | null; agent: { id: string; name: string } };

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  deliveredAt: Date | null;
}
