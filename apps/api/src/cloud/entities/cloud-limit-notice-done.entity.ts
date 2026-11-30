import { CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { CloudLimitNotice } from './cloud-limit-notice.entity.js';

/** One person marked a `cloud_limit` Inbox item done (in every workspace: the limit is the server's). */
@Entity({ name: 'cloud_limit_notice_done' })
export class CloudLimitNoticeDone {
  @PrimaryColumn({ type: 'uuid' })
  noticeId: string;
  @ManyToOne(() => CloudLimitNotice, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'notice_id' })
  notice?: Relation<CloudLimitNotice>;

  @PrimaryColumn({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  @CreateDateColumn({ type: 'timestamptz' })
  doneAt: Date;
}
