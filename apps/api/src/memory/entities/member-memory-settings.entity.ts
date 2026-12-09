import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * A person's "Learn about me" (contracts/memory.md, "Settings › Memory"), on their membership. No row: on.
 */
@Entity({ name: 'member_memory_settings' })
export class MemberMemorySettings {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @PrimaryColumn({ type: 'uuid' })
  userId: string;
  @Column({ type: 'boolean' })
  learnAboutMe: boolean;
  @Column({ type: 'timestamptz' })
  updatedAt: Date;
}
