import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import type { PluginRule } from '../../plugins/lib/abilities.js';
import type { SeenBy, ToolAnnotations, ToolState } from '../lib/tools.js';
import { McpServer } from './mcp-server.entity.js';

/**
 * A custom plugin's tool, as its server lists it, fingerprinted (`hash`: name, description, input
 * schema and annotations). New, changed and suspicious tools are Off until an owner or admin
 * reviews them; `rule` is a rule someone set, over the one it starts with.
 */
@Entity({ name: 'mcp_server_tools' })
export class McpServerTool {
  @PrimaryColumn({ type: 'uuid' })
  serverId: string;
  @ManyToOne(() => McpServer, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'server_id' })
  server?: Relation<McpServer>;

  @PrimaryColumn({ type: 'text' })
  name: string;

  @Column({ type: 'text', nullable: true })
  title: string | null;

  @Column({ type: 'text', default: '' })
  description: string;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  inputSchema: Record<string, unknown>;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  annotations: ToolAnnotations;

  @Column({ type: 'text' })
  hash: string;

  @Column({ type: 'text' })
  state: ToolState;

  @Column({ type: 'text', default: 'all' })
  seenBy: SeenBy;

  @Column({ type: 'text', nullable: true })
  rule: PluginRule | null;

  /** Why it reads like instructions to an agent (lib/poisoning.ts), for its row. */
  @Column({ type: 'text', nullable: true })
  warning: string | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  firstSeenAt: Date;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  changedAt: Date;

  @Column({ type: 'uuid', nullable: true })
  reviewedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'reviewed_by' })
  reviewer?: Relation<User>;

  @Column({ type: 'timestamptz', nullable: true })
  reviewedAt: Date | null;
}
