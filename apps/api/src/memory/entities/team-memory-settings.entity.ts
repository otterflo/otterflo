import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * A teamspace's memory mode, which its projects follow (contracts/memory.md, "Ask first"). No row: `auto`.
 */
@Entity({ name: 'team_memory_settings' })
export class TeamMemorySettings {
  @PrimaryColumn({ type: 'uuid' })
  teamId: string;
  @Column({ type: 'uuid' })
  workspaceId: string;
  @Column({ type: 'text' })
  mode: 'auto' | 'ask';
  @Column({ type: 'timestamptz' })
  updatedAt: Date;
}
