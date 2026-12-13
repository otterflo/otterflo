import { Check, Column, Entity, JoinColumn, OneToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { RUN_MODES, type RunBudget, type RunMode, type RunModel } from '../../runs/lib/run-types.js';
import type { RunBudgetCapsSetting } from '../../spend/lib/spend-types.js';
import type { StoredHelpersSettings } from '../../swarms/lib/limits.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { type Effort, effortCheck } from '../../runs/lib/effort.js';

/** A workspace's agent defaults. A workspace without a row uses the built-in defaults. */
@Entity({ name: 'agent_settings' })
@Check(`"max_run_mode" IS NULL OR "max_run_mode" IN (${RUN_MODES.map((mode) => `'${mode}'`).join(', ')})`)
@Check(effortCheck('default_effort', true))
export class AgentSettings {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @OneToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** The agent that answers in chats that haven't picked one. Null: chats are people only until an agent is named. */
  @Column({ type: 'text', nullable: true })
  defaultAgent: string | null;

  /**
   * Null: the default provider's first model. `{ provider: "auto", id: "auto" }`: Auto, for the
   * built-in agent's runs that name no model (contracts/model-routing.md, "Auto").
   */
  @Column({ type: 'jsonb', nullable: true })
  defaultModel: RunModel | null;

  /** The effort of runs whose start, chat and person name none (contracts/model-routing.md, "Effort"). Null: medium. */
  @Column({ type: 'text', nullable: true })
  defaultEffort: Effort | null;

  /** Null: 500 cents and 30 minutes. */
  @Column({ type: 'jsonb', nullable: true })
  defaultBudget: RunBudget | null;

  /** The highest mode a run may start in. Null: Full access, so every mode. */
  @Column({ type: 'text', nullable: true })
  maxRunMode: RunMode | null;

  /**
   * The model for an agent's small, quick calls (Claude Code's "small fast model"). Null: the
   * run's provider's small model, else the run's model.
   */
  @Column({ type: 'jsonb', nullable: true })
  fastModel: RunModel | null;

  /**
   * The largest `maxCostCents` a run may start with, by its person's role, as owners set it
   * (contracts/spend.md, "Role caps for one run"). A role left out, or null: its default.
   */
  @Column({ type: 'jsonb', nullable: true })
  runBudgetCaps: RunBudgetCapsSetting | null;

  /**
   * Agents talk in posts: runs created while it is on talk to people with post_message, and their
   * events are their session (contracts/agent-runs.md, "Posts and the session"). Off by default.
   */
  @Column({ type: 'boolean', default: false })
  agentPosts: boolean;

  /**
   * Runs that start runs (contracts/agent-swarms.md, "Limits"): only the values changed from the
   * defaults. Null: every default.
   */
  @Column({ type: 'jsonb', nullable: true })
  helpers: StoredHelpersSettings | null;

  /**
   * The engine that transcribes dictation first (contracts/product-api.md, "Dictation"): one of the
   * workspace's model or speech providers. Null: the first configured, in dictation's own order.
   * Removing the provider clears it.
   */
  @Column({ type: 'uuid', nullable: true })
  dictationProviderId: string | null;

  /** Agents turned off for this workspace, by id. Agents added to the registry later start on. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  disabledAgents: string[];

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
