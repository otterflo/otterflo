import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import type { PolicyTools } from '../lib/policy.js';

/**
 * One app's policy in a workspace (contracts/plugins.md, "Workspace policy"): whether its teams
 * can use it, and per tool a lock or a floor. `key`: a catalog provider id (`hubspot`) or a custom
 * server's `mcp:<serverId>`.
 */
@Entity({ name: 'plugin_policies' })
export class PluginPolicy {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @PrimaryColumn({ type: 'text' })
  key: string;

  @Column({ type: 'boolean', default: true })
  allowed: boolean;

  /** `{ "<api id>": { "kind": "lock" | "floor", "rule": Rule } }`; an API not here is up to each account. */
  @Column({ type: 'jsonb', default: () => "'{}'" })
  tools: PolicyTools;

  @Column({ type: 'uuid', nullable: true })
  updatedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'updated_by' })
  updater?: Relation<User>;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  updatedAt: Date;
}
