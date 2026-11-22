import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Better Auth `organization`. Workspace ids are UUIDs because the storage service keys on
 * them; POST /v1/workspaces picks the id before Better Auth writes the row.
 */
@Entity({ name: 'workspaces' })
export class Workspace {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  name: string;

  @Column({ type: 'text', unique: true })
  slug: string;

  @Column({ type: 'text', nullable: true })
  logo: string | null;

  /** JSON, written by Better Auth. */
  @Column({ type: 'text', nullable: true })
  metadata: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
