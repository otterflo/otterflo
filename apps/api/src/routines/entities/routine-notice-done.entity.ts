import { CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { RoutineNotice } from './routine-notice.entity.js';

/** One person marked a `routine_paused` Inbox item done. */
@Entity({ name: 'routine_notice_done' })
export class RoutineNoticeDone {
  @PrimaryColumn({ type: 'uuid' })
  noticeId: string;
  @ManyToOne(() => RoutineNotice, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'notice_id' })
  notice?: Relation<RoutineNotice>;

  @PrimaryColumn({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  @CreateDateColumn({ type: 'timestamptz' })
  doneAt: Date;
}
