import { CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { SourceColumnNotice } from './source-column-notice.entity.js';

/** One person marked a `new_columns` Inbox item done. */
@Entity({ name: 'source_column_notice_done' })
export class SourceColumnNoticeDone {
  @PrimaryColumn({ type: 'uuid' })
  noticeId: string;
  @ManyToOne(() => SourceColumnNotice, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'notice_id' })
  notice?: Relation<SourceColumnNotice>;

  @PrimaryColumn({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  @CreateDateColumn({ type: 'timestamptz' })
  doneAt: Date;
}
