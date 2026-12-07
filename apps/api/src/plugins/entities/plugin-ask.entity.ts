import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Run } from '../../runs/entities/run.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * A run that needed a provider it had no account for (contracts/plugins.md, "Agents asked for"):
 * `find_plugin_apis` named it in `notConnected`, or `run_plugin_api` had no account of the API's
 * provider. One per run and provider; `times` counts the run's calls. Kept 90 days.
 */
@Entity({ name: 'plugin_asks' })
@Index('idx_plugin_asks_workspace_id_last_at', ['workspaceId', 'lastAt'])
export class PluginAsk {
  @PrimaryColumn({ type: 'uuid' })
  runId: string;
  @ManyToOne(() => Run, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'run_id' })
  run?: Relation<Run>;

  /** The connect service's provider id, `notion`. */
  @PrimaryColumn({ type: 'text' })
  provider: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'integer', default: 1 })
  times: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  lastAt: Date;
}
