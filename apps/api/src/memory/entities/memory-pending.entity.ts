import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * An extraction window (contracts/memory.md, "Extraction", "When"): a chat's or a task's, open while
 * things happen there, firing once they go quiet.
 */
@Entity({ name: 'memory_pending' })
export class MemoryPending {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  /** `chat:<id>` or `task:<id>`. */
  @PrimaryColumn({ type: 'text' })
  key: string;
  @Column({ type: 'uuid', nullable: true })
  chatId: string | null;
  @Column({ type: 'text', nullable: true })
  taskId: string | null;
  @Column({ type: 'timestamptz' })
  openedAt: Date;
  @Column({ type: 'timestamptz' })
  fireAt: Date;
  @Column({ type: 'integer' })
  attempts: number;
  @Column({ type: 'boolean' })
  retryTomorrow: boolean;
}
