import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { chatUrl, fileUrl, taskUrl } from '../../common/lib/app-links.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { hitPattern } from '../../search/lib/query.js';
import { readerScope, type ResultKind } from '../../search/lib/scope.js';
import { folderOf } from '../../search/lib/text.js';
import { SearchQueryService } from '../../search/services/search-query.service.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import { primaryRole } from '../../workspaces/services/workspace-access.service.js';
import { answerQuery, contentWords, wordsOf } from '../lib/answer-query.js';
import { bestPassage, isExcerpt } from '../lib/passages.js';
import type { PromptSource } from '../lib/prompt.js';

/** At most this many things are read for an answer, and this many people. */
export const MAX_SOURCES = 8;
export const MAX_PEOPLE = 3;

/** A source as the stream sends it (contracts/search.md, "The stream"). */
export interface AnswerSourceView {
  n: number;
  kind: 'file' | 'task' | 'chat' | 'person';
  title: string;
  path: string | null;
  nodeId: string | null;
  taskId: string | null;
  chatId: string | null;
  messageId: string | null;
  commentId: string | null;
  userId: string | null;
  teamId: string | null;
  status: string | null;
  url: string | null;
  passage: string;
  updatedAt: string | null;
}

/** A source with what the API keeps of it: the share root it is in, for a chat made from the answer. */
export interface AnswerSource extends AnswerSourceView {
  rootId: string | null;
}

/** What the stream shows of a source: everything but the API's own fields. */
export const sourceView = ({ rootId: _rootId, ...view }: AnswerSource): AnswerSourceView => view;

const ROLE_NAMES = { owner: 'Owner', admin: 'Admin', member: 'Member' } as const;

/**
 * The sources an answer reads (contracts/search.md, "Sources: who sees what"): found by the
 * search itself, as the caller, with its hidden parts, narrowed by kind and team; each with its
 * best passage. Then the workspace's members whose name the question has. Nothing else.
 */
@Injectable()
export class AnswerSourcesService {
  private readonly webUrl: string;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly shareRoots: ShareRootsService,
    private readonly queries: SearchQueryService,
    @InjectEnv() env: Env,
  ) {
    this.webUrl = env.WEB_URL;
  }

  async find(input: {
    workspaceId: string;
    slug: string;
    userId: string;
    question: string;
    /** The thread's earlier questions, newest first. */
    earlier: readonly string[];
    kinds?: readonly ResultKind[];
    team?: { rootId: string; name: string } | null;
  }): Promise<AnswerSource[]> {
    const query = answerQuery(input.question, input.earlier);
    if (!query) return [];
    const scope = readerScope({
      userId: input.userId,
      access: await this.shareRoots.accessOf(input.workspaceId, input.userId),
      kinds: input.kinds,
      team: input.team ?? null,
    });
    const pattern = hitPattern(query);
    const found = await this.queries.withText(input.workspaceId, scope, query, MAX_SOURCES);
    const sources: AnswerSource[] = found.map(({ hit, text, rootId }, index) => {
      const title = hit.kind === 'chat' ? (hit.title ?? 'New chat') : (hit.title ?? hit.path?.split('/').pop() ?? 'Untitled');
      const url =
        hit.kind === 'chat'
          ? chatUrl(this.webUrl, input.slug, { id: hit.chatId!, title: hit.title })
          : hit.kind === 'task' && hit.taskId
            ? taskUrl(this.webUrl, input.slug, { id: hit.taskId, title: hit.title })
            : hit.nodeId
              ? fileUrl(this.webUrl, input.slug, { id: hit.nodeId, name: hit.title ?? '' })
              : null;
      return {
        n: index + 1,
        kind: hit.kind,
        title,
        path: hit.path,
        nodeId: hit.nodeId,
        taskId: hit.taskId,
        chatId: hit.chatId,
        messageId: hit.messageId,
        commentId: hit.commentId,
        userId: null,
        teamId: hit.teamId,
        status: hit.status,
        url,
        passage: bestPassage(text || title, pattern),
        updatedAt: hit.updatedAt,
        rootId,
      };
    });
    // People: kept out of a search narrowed to some kinds or one team.
    if (!input.kinds?.length && !input.team) {
      for (const person of await this.people(input.workspaceId, [input.question, ...input.earlier])) {
        sources.push({ ...person, n: sources.length + 1 });
      }
    }
    return sources;
  }

  /** Members whose name has a word of the question, by how many: their role and teams, never their address. */
  private async people(workspaceId: string, questions: readonly string[]): Promise<Array<Omit<AnswerSource, 'n'>>> {
    const words = new Set(questions.flatMap(contentWords).filter((word) => word.length >= 2));
    if (!words.size) return [];
    const members: Array<{ user_id: string; name: string | null; role: string }> = await this.dataSource.query(
      `SELECT m."user_id", u."name", m."role" FROM "workspace_members" m JOIN "users" u ON u."id" = m."user_id" WHERE m."workspace_id" = $1`,
      [workspaceId],
    );
    const matched = members
      .map((member) => ({ member, hits: wordsOf(member.name ?? '').filter((word) => words.has(word)).length }))
      .filter(({ member, hits }) => hits > 0 && member.name?.trim())
      .sort((a, b) => b.hits - a.hits || a.member.name!.localeCompare(b.member.name!))
      .slice(0, MAX_PEOPLE)
      .map(({ member }) => member);
    if (!matched.length) return [];
    const teams: Array<{ user_id: string; name: string }> = await this.dataSource.query(
      `SELECT tm."user_id", t."name" FROM "team_members" tm JOIN "teams" t ON t."id" = tm."team_id"
       WHERE t."workspace_id" = $1 AND tm."user_id" = ANY($2::uuid[]) ORDER BY lower(t."name")`,
      [workspaceId, matched.map((member) => member.user_id)],
    );
    return matched.map((member) => {
      const theirs = teams.filter((team) => team.user_id === member.user_id).map((team) => team.name);
      return {
        kind: 'person' as const,
        title: member.name!.trim(),
        path: null,
        nodeId: null,
        taskId: null,
        chatId: null,
        messageId: null,
        commentId: null,
        userId: member.user_id,
        teamId: null,
        status: null,
        url: null,
        passage: [ROLE_NAMES[primaryRole(member.role)], theirs.join(', ')].filter(Boolean).join(' · '),
        updatedAt: null,
        rootId: null,
      };
    });
  }
}

/** A source as the model reads it: where it is and when it changed, besides its passage. */
export function promptSource(source: AnswerSource): PromptSource {
  const where =
    source.kind === 'person'
      ? null
      : source.kind === 'chat'
        ? 'a chat'
        : [source.path ? folderOf(source.path) : null, source.kind === 'task' && source.taskId ? `task ${source.taskId}` : null, source.status ? `status ${source.status}` : null]
            .filter(Boolean)
            .join(', ') || null;
  return {
    n: source.n,
    kind: source.kind,
    title: source.title,
    where,
    changed: source.updatedAt ? source.updatedAt.slice(0, 10) : null,
    passage: source.passage,
    excerpt: source.kind !== 'person' && isExcerpt(source.passage),
  };
}
