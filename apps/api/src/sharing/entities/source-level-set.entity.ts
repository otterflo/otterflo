import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Source } from '../../sources/entities/source.entity.js';
import type { SeenLevels } from '../lib/source-uses.js';

/**
 * The column levels a look at a data source saw: an audience's levels on it, as the runner was
 * sent them (contracts/chat-sharing.md, "Hidden parts"). Steps, calls and messages of shared chats
 * name one by its id, made from the source, the audience and the levels, so equal looks share it.
 * A reader is compared with these, not with what that audience may see today.
 */
@Entity({ name: 'source_level_sets' })
export class SourceLevelSet {
  @PrimaryColumn({ type: 'text' })
  id: string;

  @Index()
  @Column({ type: 'uuid' })
  sourceId: string;
  @ManyToOne(() => Source, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'source_id' })
  source?: Relation<Source>;

  /** The audience's id, or `default` for the default audience. */
  @Column({ type: 'text' })
  audienceKey: string;

  /** Schema, table and column to `visible` or `masked:<mask>`; a column left out was hidden. */
  @Column({ type: 'jsonb' })
  levels: SeenLevels;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
