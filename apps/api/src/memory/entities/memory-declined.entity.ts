import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * A Not now (contracts/memory.md, "Ask first: suggestions"): its fingerprint for 90 days, so
 * extraction doesn't suggest the same fact there again.
 */
@Entity({ name: 'memory_declined' })
export class MemoryDeclined {
  @PrimaryGeneratedColumn('uuid')
  id: string;
  @Column({ type: 'uuid' })
  workspaceId: string;
  @Column({ type: 'text' })
  scopeKey: string;
  @Column({ type: 'text' })
  fingerprint: string;
  @Column({ type: 'uuid', nullable: true })
  declinedBy: string | null;
  @CreateDateColumn({ type: 'timestamptz' })
  declinedAt: Date;
}
