import { Check, Column, Entity, JoinColumn, ManyToOne, OneToOne, PrimaryColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { POLICY_MODES, type PolicyMode } from '../lib/policy.js';

/**
 * A workspace's plugin settings (contracts/plugins.md, "Workspace policy"): `any` plugin, or only
 * the `approved` ones, and whether the desktop app may add local MCP servers. No row: `any`, local
 * servers allowed.
 */
@Entity({ name: 'workspace_plugin_settings' })
@Check(`"mode" IN (${POLICY_MODES.map((mode) => `'${mode}'`).join(', ')})`)
export class WorkspacePluginSettings {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @OneToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'text', default: 'any' })
  mode: PolicyMode;

  /** Local MCP servers in the desktop app (owners and admins switch it). */
  @Column({ type: 'boolean', default: true })
  allowLocal: boolean;

  @Column({ type: 'uuid', nullable: true })
  updatedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'updated_by' })
  updater?: Relation<User>;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  updatedAt: Date;
}
