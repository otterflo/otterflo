import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/**
 * What a run loaded at its start (contracts/memory.md, "Ranking"): the memory ids, the characters,
 * whether any was hidden, and the share roots of their files.
 */
@Entity({ name: 'run_memories' })
export class RunMemories {
  @PrimaryColumn({ type: 'uuid' })
  runId: string;
  @Column({ type: 'uuid' })
  workspaceId: string;
  @Column({ type: 'text', array: true })
  memoryIds: string[];
  @Column({ type: 'integer' })
  chars: number;
  @Column({ type: 'boolean' })
  hidden: boolean;
  @Column({ type: 'uuid', array: true })
  roots: string[];
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
