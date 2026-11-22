import { Check, Column, Entity, JoinColumn, OneToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { RUN_MODES, type RunBudget, type RunMode, type RunModel } from '../../runs/run-types.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/** A workspace's agent defaults. A workspace without a row uses the built-in defaults. */
@Entity({ name: 'agent_settings' })
@Check(`"max_run_mode" IS NULL OR "max_run_mode" IN (${RUN_MODES.map((mode) => `'${mode}'`).join(', ')})`)
export class AgentSettings {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @OneToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** The agent that answers in chats that haven't picked one. Null: chats are people only until an agent is named. */
  @Column({ type: 'text', nullable: true })
  defaultAgent: string | null;

  /** Null: the default provider's first model. */
  @Column({ type: 'jsonb', nullable: true })
  defaultModel: RunModel | null;

  /** Null: 500 cents and 30 minutes. */
  @Column({ type: 'jsonb', nullable: true })
  defaultBudget: RunBudget | null;

  /** The highest mode a run may start in. Null: Full access, so every mode. */
  @Column({ type: 'text', nullable: true })
  maxRunMode: RunMode | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
