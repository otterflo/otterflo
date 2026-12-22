import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import type { ConnectionStatus } from '../lib/servers.js';
import { McpServer } from './mcp-server.entity.js';

/**
 * A sign-in to a custom plugin: the workspace's one (shared) or a person's (each person, only me).
 * Its credentials (tokens or a key) are sealed with the keyring, bound to the row. `tools`: the
 * tools this connection's listing had, for which tools only some people see.
 */
@Entity({ name: 'mcp_server_connections' })
@Index('uq_mcp_server_connections_workspace', { synchronize: false })
@Index('uq_mcp_server_connections_person', { synchronize: false })
@Index('idx_mcp_server_connections_user_id', { synchronize: false })
export class McpServerConnection {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  serverId: string;
  @ManyToOne(() => McpServer, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'server_id' })
  server?: Relation<McpServer>;

  @Column({ type: 'text' })
  ownerKind: 'workspace' | 'person';

  @Column({ type: 'uuid', nullable: true })
  userId: string | null;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  @Column({ type: 'text' })
  credentialsSealed: string;

  @Column({ type: 'timestamptz', nullable: true })
  expiresAt: Date | null;

  @Column({ type: 'text', default: 'connected' })
  status: ConnectionStatus;

  @Column({ type: 'text', nullable: true })
  statusMessage: string | null;

  /** Who it signed in as, when the server says. */
  @Column({ type: 'text', nullable: true })
  handle: string | null;

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  tools: string[];

  @Column({ type: 'timestamptz', nullable: true })
  toolsRefreshedAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  connectedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'connected_by' })
  connector?: Relation<User>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
