import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * One memory file in the index (contracts/memory.md, "The index"): a team's, a project's or a person's
 * MEMORY.md in storage, or the workspace's own (no node). Derived from the files; rebuilt at will.
 */
@Entity({ name: 'memory_files' })
export class MemoryFile {
  @PrimaryGeneratedColumn('uuid')
  id: string;
  @Column({ type: 'uuid' })
  workspaceId: string;
  @Column({ type: 'uuid', nullable: true })
  nodeId: string | null;
  @Column({ type: 'uuid', nullable: true })
  rootId: string | null;
  @Column({ type: 'text' })
  scope: 'workspace' | 'team' | 'project' | 'personal';
  @Column({ type: 'uuid', nullable: true })
  teamId: string | null;
  @Column({ type: 'uuid', nullable: true })
  projectId: string | null;
  /** A personal file's person. */
  @Column({ type: 'uuid', nullable: true })
  userId: string | null;
  @Column({ type: 'text' })
  path: string;
  @Column({ type: 'integer' })
  version: number;
  /** The change event that last wrote it (contracts/change-events.md). */
  @Column({ type: 'bigint', nullable: true })
  eventSeq: string | null;
  @Column({ type: 'integer' })
  bytes: number;
  @Column({ type: 'integer' })
  facts: number;
  @Column({ type: 'integer' })
  past: number;
  @Column({ type: 'text', nullable: true })
  problem: 'over_limit' | 'unreadable' | null;
  @Column({ type: 'timestamptz' })
  indexedAt: Date;
}
