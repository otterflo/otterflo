import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { McpServer } from '../../mcp-servers/entities/mcp-server.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import type { AbilityId, PluginRule } from '../lib/abilities.js';
import { PluginAccount } from './plugin-account.entity.js';

/**
 * One rule that changed (contracts/plugins.md, "What changed"): of a connected account, or of a
 * custom plugin's tool. Written with the change, by lib/rule-log.ts alone.
 */
@Entity({ name: 'plugin_rule_changes' })
// A plugin's newest changes; and a plugin that goes looks its rows up here (created by a migration).
@Index('idx_plugin_rule_changes_account_id_created_at', { synchronize: false })
@Index('idx_plugin_rule_changes_mcp_server_id_created_at', { synchronize: false })
export class PluginRuleChange {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** The account; null for a custom plugin's tool. */
  @Column({ type: 'uuid', nullable: true })
  accountId: string | null;
  @ManyToOne(() => PluginAccount, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'account_id' })
  account?: Relation<PluginAccount>;

  @Column({ type: 'uuid', nullable: true })
  mcpServerId: string | null;
  @ManyToOne(() => McpServer, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mcp_server_id' })
  mcpServer?: Relation<McpServer>;

  /** The ability whose rule it is; null for one tool's. */
  @Column({ type: 'text', nullable: true })
  ability: AbilityId | null;

  /** The tool whose rule it is: an API's id, or a custom plugin's tool's name. */
  @Column({ type: 'text', nullable: true })
  api: string | null;

  /** The ability's or the tool's words then. */
  @Column({ type: 'text' })
  label: string;

  @Column({ type: 'text' })
  fromRule: PluginRule;

  @Column({ type: 'text' })
  toRule: PluginRule;

  /** Who changed it. Null: they aren't on this server any more. */
  @Column({ type: 'uuid', nullable: true })
  userId: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  /** The run of the agent that made it for them. No foreign key: the run goes with its chat. */
  @Column({ type: 'uuid', nullable: true })
  runId: string | null;

  /** The workspace's policy changed what holds, not the plugin's own rules. */
  @Column({ type: 'boolean', default: false })
  byPolicy: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
