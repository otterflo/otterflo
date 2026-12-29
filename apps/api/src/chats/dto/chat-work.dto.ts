import { ApiProperty } from '@nestjs/swagger';
import { PR_STATES, type PullRequestState } from '../../github/lib/github-types.js';
import { ABOUT_KINDS, type AboutKind } from '../lib/chat-work.js';
import { LOOKED_AT, ROW_TEXT_CHARS } from '../lib/last-message.js';

/** A branch's pull request, on a chat's row and on Files Home. */
export class WorkPullRequestDto {
  @ApiProperty({ example: 212 })
  number: number;

  @ApiProperty({ example: 'Add Retry-After to 429 answers' })
  title: string;

  @ApiProperty({ enum: PR_STATES })
  state: PullRequestState;

  @ApiProperty()
  draft: boolean;

  @ApiProperty({ example: 'https://github.com/acme/api/pull/212' })
  url: string;
}

export class ChatWorkAboutDto {
  @ApiProperty({
    enum: ABOUT_KINDS,
    description:
      '`repo`: the repo it worked in. `file`: the file its newest finished run changed (of several, the one with the most changed lines). ' +
      'Whichever came last, and the repo when one run did both. `project`, `team`: its focus, when it did neither.',
  })
  kind: AboutKind;

  @ApiProperty({ example: 'api', description: "The repo's own name without its owner, or the file's, project's or team's name." })
  name: string;

  @ApiProperty({ example: '/Engineering/api' })
  path: string;

  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: "Null for a file in the caller's Private folder, one not counted yet, and a repo mounted before folders had one." })
  nodeId: string | null;

  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: "The team folder it sits in; null for a file in the caller's Private folder." })
  teamId: string | null;

  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: 'Set for `repo` only.' })
  mountId: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'otterflo/chat-4f0e2a77-rate-limits', description: 'Set for `repo` only.' })
  branch: string | null;
}

export class ChatWorkChangesDto {
  @ApiProperty({ type: Number, nullable: true, example: 64, description: 'Null when no lines were counted (not yet, or no text files).' })
  added: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 21 })
  removed: number | null;

  @ApiProperty({ example: 3 })
  files: number;
}

export class ChatWorkMessageDto {
  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: 'Null once their account is gone.' })
  authorId: string | null;

  @ApiProperty({ example: 'Riley Moore', description: 'Their name when they wrote it.' })
  authorName: string;

  @ApiProperty({ example: 'Could they move up too?', maxLength: ROW_TEXT_CHARS, description: 'The message as typed, on one line, cut to fit with "…" at its end.' })
  text: string;

  @ApiProperty({ type: String, format: 'date-time', description: "The message's `createdAt`." })
  at: Date;
}

export class ChatWorkItemDto {
  @ApiProperty({ format: 'uuid' })
  chatId: string;

  @ApiProperty({ type: ChatWorkAboutDto, nullable: true, description: 'What the chat is about. Null when only `lastMessage` has something to say.' })
  about: ChatWorkAboutDto | null;

  @ApiProperty({
    type: ChatWorkChangesDto,
    nullable: true,
    description:
      '`repo`: the whole branch against its base, as its last finished turn left it. `file`: what that run changed, only the files the caller can open. ' +
      'Null when there is nothing to count, or the last count is out of date (a turn was undone since, or the last run was on a Mac).',
  })
  changes: ChatWorkChangesDto | null;

  @ApiProperty({ type: WorkPullRequestDto, nullable: true, description: "The branch's pull request, for `repo` only." })
  pullRequest: WorkPullRequestDto | null;

  @ApiProperty({
    type: ChatWorkMessageDto,
    nullable: true,
    description:
      `The newest message a person typed, in a chat with other people. Null where the caller is alone, and when nobody typed any of the chat's newest ${LOOKED_AT} messages. Never an agent's or a routine's words, ` +
      'nor what Otterflo writes for a person: the answer to a card, what a comment asks an agent, "Ask Otterflo to fix".',
  })
  lastMessage: ChatWorkMessageDto | null;
}

/** `GET /v1/workspaces/:id/chat-work` (contracts/product-api.md, "What chats are about"). */
export class ChatWorkDto {
  @ApiProperty({ type: ChatWorkItemDto, isArray: true, description: "In the chat list's order. A chat with nothing to say isn't here." })
  items: ChatWorkItemDto[];
}
