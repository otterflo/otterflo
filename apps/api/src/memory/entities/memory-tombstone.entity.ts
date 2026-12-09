import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * A forgotten memory (contracts/memory.md, "Forget"): its fingerprint, never its text, so Otterflo
 * doesn't learn it again for 180 days, and the file's version before, so Restore finds the line
 * for 30.
 */
@Entity({ name: 'memory_forgotten' })
export class MemoryTombstone {
  @PrimaryGeneratedColumn('uuid')
  id: string;
  @Column({ type: 'uuid' })
  workspaceId: string;
  @Column({ type: 'text' })
  scopeKey: string;
  @Column({ type: 'uuid', nullable: true })
  nodeId: string | null;
  @Column({ type: 'uuid', nullable: true })
  userId: string | null;
  @Column({ type: 'text' })
  memoryId: string;
  @Column({ type: 'text' })
  fingerprint: string;
  @Column({ type: 'text' })
  section: 'current' | 'past';
  @Column({ type: 'integer' })
  versionBefore: number;
  @Column({ type: 'uuid', nullable: true })
  forgottenBy: string | null;
  @CreateDateColumn({ type: 'timestamptz' })
  forgottenAt: Date;
  @Column({ type: 'timestamptz', nullable: true })
  restoredAt: Date | null;
}
