import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { NEW_COLUMN_POLICIES, type NewColumnPolicy } from '../lib/source-types.js';
import type { NoticeColumn } from '../lib/notice-types.js';
import { Source } from './source.entity.js';

/**
 * A `new_columns` Inbox item (contracts/data-sources.md, "New columns"): an introspection found
 * columns the source didn't have, recorded with what they got then. Its owners (the workspace's
 * owners and admins) are worked out when the Inbox is read.
 */
@Entity({ name: 'source_column_notices' })
@Check(`"policy" IN (${NEW_COLUMN_POLICIES.map((policy) => `'${policy}'`).join(', ')})`)
@Index(['workspaceId', 'createdAt'])
export class SourceColumnNotice {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Index()
  @Column({ type: 'uuid' })
  sourceId: string;
  @ManyToOne(() => Source, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'source_id' })
  source?: Relation<Source>;

  /** The source's new-column policy when they were found. */
  @Column({ type: 'text' })
  policy: NewColumnPolicy;

  /** `{ columns, visible, masked, hidden }`, over every new column. */
  @Column({ type: 'jsonb' })
  counts: { columns: number; visible: number; masked: number; hidden: number };

  /** The first 1,000 new columns, with what they got. */
  @Column({ type: 'jsonb' })
  columns: NoticeColumn[];

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
