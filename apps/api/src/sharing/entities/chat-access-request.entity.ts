import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { CHAT_MEMBER_ACCESS, type ChatMemberAccess } from '../../chats/entities/chat-member.entity.js';
import { Chat } from '../../chats/entities/chat.entity.js';
import { Member } from '../../members/entities/member.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { ACCESS_REQUEST_STATUSES, type AccessRequestStatus } from '../lib/access-requests.js';

const ACCESS_LIST = CHAT_MEMBER_ACCESS.map((access) => `'${access}'`).join(', ');

/**
 * A person's request for access to a chat (contracts/chat-sharing.md, "Requesting access"). It
 * hangs on the requester's membership of the chat's workspace, so it goes when they leave.
 * `status` stays `open` past `expiresAt` until something reads it: the API treats it as expired
 * from then on (lib/access-requests.ts, `statusAt`).
 */
@Entity({ name: 'chat_access_requests' })
@Check(`"access" IN (${ACCESS_LIST})`)
@Check(`"granted_access" IN (${ACCESS_LIST})`)
@Check(`"status" IN (${ACCESS_REQUEST_STATUSES.map((status) => `'${status}'`).join(', ')})`)
// One open request per person per chat (a partial unique index, created in the migration).
@Index('uq_chat_access_requests_chat_id_requester_id_open', { synchronize: false })
// A person's requests, for the rate limits and their denials.
@Index(['requesterId', 'createdAt'])
// The open requests of a workspace, for whoever answers them.
@Index(['workspaceId', 'status'])
export class ChatAccessRequest {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  chatId: string;
  @ManyToOne(() => Chat, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'chat_id' })
  chat?: Relation<Chat>;

  /** The chat's workspace. With `requesterId`, the requester's membership of it. */
  @Column({ type: 'uuid' })
  workspaceId: string;

  @Column({ type: 'uuid' })
  requesterId: string;
  @ManyToOne(() => Member, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
    { name: 'requester_id', referencedColumnName: 'userId' },
  ])
  membership?: Relation<Member>;

  /** What they asked for. */
  @Column({ type: 'text' })
  access: ChatMemberAccess;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ type: 'text', default: 'open' })
  status: AccessRequestStatus;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  /** Who approved or denied it. Null until answered, and once that person is deleted. */
  @Column({ type: 'uuid', nullable: true })
  answeredBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'answered_by' })
  answerer?: Relation<User>;

  /** When it was approved, denied, withdrawn or found expired. */
  @Column({ type: 'timestamptz', nullable: true })
  answeredAt: Date | null;

  /** What an approval gave: the requested access or lower. */
  @Column({ type: 'text', nullable: true })
  grantedAccess: ChatMemberAccess | null;

  /** The note sent with a denial. */
  @Column({ type: 'text', nullable: true })
  answerNote: string | null;

  /** When the requester marked their denial done in the Inbox. */
  @Column({ type: 'timestamptz', nullable: true })
  doneAt: Date | null;
}
