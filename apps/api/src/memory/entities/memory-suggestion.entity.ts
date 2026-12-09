import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * A memory waiting for someone's Add under Ask first (contracts/memory.md, "Ask first: suggestions"),
 * or a member's Suggest to a file they can't change.
 */
@Entity({ name: 'memory_suggestions' })
export class MemorySuggestion {
  @PrimaryGeneratedColumn('uuid')
  id: string;
  @Column({ type: 'uuid' })
  workspaceId: string;
  @Column({ type: 'text' })
  scope: 'workspace' | 'team' | 'project';
  @Column({ type: 'uuid', nullable: true })
  teamId: string | null;
  @Column({ type: 'uuid', nullable: true })
  projectId: string | null;
  /** `workspace`, `team:<id>` or `project:<id>`. */
  @Column({ type: 'text' })
  scopeKey: string;
  @Column({ type: 'text' })
  text: string;
  @Column({ type: 'text' })
  factKind: string;
  @Column({ type: 'date' })
  since: string;
  @Column({ type: 'text', nullable: true })
  replaces: string | null;
  @Column({ type: 'text', nullable: true })
  source: string | null;
  @Column({ type: 'jsonb' })
  evidence: string[];
  @Column({ type: 'uuid' })
  askerId: string;
  @Column({ type: 'jsonb', nullable: true })
  askerAgent: { id: string; name: string } | null;
  @Column({ type: 'uuid', nullable: true })
  runId: string | null;
  @Column({ type: 'uuid', nullable: true })
  chatId: string | null;
  @Column({ type: 'text', nullable: true })
  taskId: string | null;
  @Column({ type: 'text' })
  from: 'extraction' | 'remember' | 'share' | 'person';
  @Column({ type: 'text' })
  status: 'pending' | 'deciding' | 'added' | 'dismissed' | 'expired';
  @Column({ type: 'uuid', nullable: true })
  decidedBy: string | null;
  @Column({ type: 'text', nullable: true })
  memoryId: string | null;
  @Column({ type: 'text' })
  fingerprint: string;
  @Column({ type: 'text', nullable: true })
  reason: string | null;
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
  @Column({ type: 'timestamptz' })
  expiresAt: Date;
  @Column({ type: 'timestamptz', nullable: true })
  handledAt: Date | null;
}
