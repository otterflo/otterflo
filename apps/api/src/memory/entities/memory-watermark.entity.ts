import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * How far extraction read a chat or a task (contracts/memory.md, "Extraction").
 */
@Entity({ name: 'memory_watermarks' })
export class MemoryWatermark {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @PrimaryColumn({ type: 'text' })
  key: string;
  @Column({ type: 'uuid', nullable: true })
  chatId: string | null;
  @Column({ type: 'text', nullable: true })
  taskId: string | null;
  @Column({ type: 'timestamptz' })
  readUntil: Date;
  @Column({ type: 'timestamptz' })
  updatedAt: Date;
}
