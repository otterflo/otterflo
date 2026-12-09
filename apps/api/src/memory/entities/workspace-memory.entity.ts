import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * One version of the workspace's own memory file, `/MEMORY.md` (contracts/memory.md, "The workspace's
 * file"): stored by Otterflo, as the workspace's instructions are.
 */
@Entity({ name: 'workspace_memory' })
export class WorkspaceMemoryVersion {
  @PrimaryGeneratedColumn('uuid')
  id: string;
  @Column({ type: 'uuid' })
  workspaceId: string;
  @Column({ type: 'integer' })
  version: number;
  @Column({ type: 'text' })
  content: string;
  @Column({ type: 'text', nullable: true })
  reason: string | null;
  @Column({ type: 'integer', nullable: true })
  restoredFrom: number | null;
  @Column({ type: 'uuid', nullable: true })
  createdBy: string | null;
  @Column({ type: 'text' })
  createdByName: string;
  @Column({ type: 'jsonb', nullable: true })
  agent: { id: string; name: string } | null;
  @Column({ type: 'uuid', nullable: true })
  runId: string | null;
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
