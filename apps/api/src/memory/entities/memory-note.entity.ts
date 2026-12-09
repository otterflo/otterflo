import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * An automatic save or suggestion, and where it was shown (contracts/memory.md, "The chat line"):
 * the chat's or task's line, Recently remembered, Undo's 7 days and the undo rate.
 */
@Entity({ name: 'memory_notes' })
export class MemoryNote {
  @PrimaryGeneratedColumn('uuid')
  id: string;
  @Column({ type: 'uuid' })
  workspaceId: string;
  @Column({ type: 'uuid', nullable: true })
  chatId: string | null;
  @Column({ type: 'text', nullable: true })
  taskId: string | null;
  @Column({ type: 'uuid', nullable: true })
  runId: string | null;
  @Column({ type: 'text', nullable: true })
  memoryId: string | null;
  @Column({ type: 'uuid', nullable: true })
  suggestionId: string | null;
  @Column({ type: 'text' })
  action: 'saved' | 'replaced' | 'suggested' | 'kept_personal';
  @Column({ type: 'text' })
  scope: 'workspace' | 'team' | 'project' | 'personal';
  @Column({ type: 'text' })
  scopeKey: string;
  @Column({ type: 'uuid', nullable: true })
  teamId: string | null;
  @Column({ type: 'uuid', nullable: true })
  projectId: string | null;
  /** The person whose work it was learned from. */
  @Column({ type: 'uuid' })
  userId: string;
  /** The fact as saved; null once it is forgotten. */
  @Column({ type: 'text', nullable: true })
  text: string | null;
  /** The fact it replaced. */
  @Column({ type: 'text', nullable: true })
  was: string | null;
  @Column({ type: 'text', nullable: true })
  shareTo: string | null;
  @Column({ type: 'boolean' })
  hidden: boolean;
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
  @Column({ type: 'timestamptz', nullable: true })
  undoneAt: Date | null;
  @Column({ type: 'uuid', nullable: true })
  undoneBy: string | null;
}
