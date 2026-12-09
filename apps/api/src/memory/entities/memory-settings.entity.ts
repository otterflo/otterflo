import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * A workspace's memory switches and mode (contracts/memory.md, "Settings › Memory"). No row: on, `auto`.
 */
@Entity({ name: 'memory_settings' })
export class MemorySettings {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @Column({ type: 'boolean' })
  enabled: boolean;
  @Column({ type: 'boolean' })
  learn: boolean;
  @Column({ type: 'text' })
  mode: 'auto' | 'ask';
  @Column({ type: 'timestamptz' })
  updatedAt: Date;
}
