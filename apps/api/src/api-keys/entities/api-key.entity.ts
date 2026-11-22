import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity.js';

/**
 * Better Auth API key plugin `apikey`. Each key belongs to one person (`referenceId`) and one
 * workspace (`metadata.workspaceId`). Only a hash of the key is stored.
 */
@Entity({ name: 'api_keys' })
export class ApiKey {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'text', default: 'default' })
  configId: string;

  @Column({ type: 'text', nullable: true })
  name: string | null;

  /** The first characters of the key, for display. */
  @Column({ type: 'text', nullable: true })
  start: string | null;

  @Column({ type: 'text', nullable: true })
  prefix: string | null;

  /** The hashed key. */
  @Index()
  @Column({ type: 'text' })
  key: string;

  @Column({ type: 'integer', nullable: true })
  refillInterval: number | null;

  @Column({ type: 'integer', nullable: true })
  refillAmount: number | null;

  @Column({ type: 'timestamptz', nullable: true })
  lastRefillAt: Date | null;

  @Column({ type: 'boolean', nullable: true, default: true })
  enabled: boolean | null;

  @Column({ type: 'boolean', nullable: true, default: true })
  rateLimitEnabled: boolean | null;

  @Column({ type: 'integer', nullable: true })
  rateLimitTimeWindow: number | null;

  @Column({ type: 'integer', nullable: true })
  rateLimitMax: number | null;

  @Column({ type: 'integer', nullable: true, default: 0 })
  requestCount: number | null;

  @Column({ type: 'integer', nullable: true })
  remaining: number | null;

  @Column({ type: 'timestamptz', nullable: true })
  lastRequest: Date | null;

  /**
   * The MCP client (agent) that last used the key, from its `clientInfo`; null when that was
   * plain REST. Written by auth/services/api-key-usage.service.ts, not by Better Auth.
   */
  @Column({ type: 'jsonb', nullable: true })
  lastUsedBy: { id: string; name: string } | null;

  @Column({ type: 'timestamptz', nullable: true })
  expiresAt: Date | null;

  @Column({ type: 'text', nullable: true })
  permissions: string | null;

  /** JSON, written by Better Auth: `{ "workspaceId": "…" }`. */
  @Column({ type: 'text', nullable: true })
  metadata: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  /** The person the key acts as. */
  @Index()
  @Column({ type: 'uuid' })
  referenceId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'reference_id' })
  user?: Relation<User>;
}
