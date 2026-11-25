import type { InboxJoinRequestDto, JoinRequestDto } from '../dto/workspace-addresses.dto.js';
import { type JoinRequestStatus, joinRequestStatusAt } from './join-requests.js';

/** A request to join as read with its people. */
export interface JoinRequestRow {
  id: string;
  workspace_id: string;
  user_id: string;
  status: JoinRequestStatus;
  created_at: Date;
  expires_at: Date;
  answered_at: Date | null;
  answered_by: string | null;
  person_name: string | null;
  person_email: string;
  person_image: string | null;
  person_verified: boolean;
  answerer_name: string | null;
  answerer_email: string | null;
}

export const JOIN_REQUEST_COLUMNS = `r."id", r."workspace_id", r."user_id", r."status", r."created_at", r."expires_at", r."answered_at", r."answered_by",
  u."name" AS "person_name", u."email" AS "person_email", u."image" AS "person_image", u."email_verified" AS "person_verified",
  a."name" AS "answerer_name", a."email" AS "answerer_email"`;
export const JOIN_REQUEST_JOINS = `JOIN "users" u ON u."id" = r."user_id" LEFT JOIN "users" a ON a."id" = r."answered_by"`;

const nameOf = (name: string | null, email: string | null) => name?.trim() || email || 'Former member';

/** What the person asking sees. */
export function toJoinRequestDto(row: Pick<JoinRequestRow, 'id' | 'status' | 'created_at' | 'expires_at' | 'answered_at'>, now = new Date()): JoinRequestDto {
  return {
    id: row.id,
    status: joinRequestStatusAt({ status: row.status, expiresAt: row.expires_at }, now),
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    answeredAt: row.answered_at,
  };
}

/** What owners and admins see in their Inbox. */
export function toInboxJoinRequestDto(row: JoinRequestRow, handledAt: Date | null, now = new Date()): InboxJoinRequestDto {
  return {
    kind: 'join_request',
    request: {
      ...toJoinRequestDto(row, now),
      person: {
        userId: row.user_id,
        name: nameOf(row.person_name, row.person_email),
        email: row.person_email,
        image: row.person_image,
        emailVerified: !!row.person_verified,
      },
      answeredBy: row.answered_by ? { userId: row.answered_by, name: nameOf(row.answerer_name, row.answerer_email) } : null,
    },
    handledAt,
  };
}
