import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { AboutThing, AboutTold, AboutUses, StoredAbout } from '../../chats/lib/message-about.js';
import { AboutKindsService, type AboutPerson } from '../../chats/services/about-kinds.service.js';
import { ACCOUNT_USE_ROWS } from '../../sharing/lib/plugin-uses.js';
import { useKey } from '../../sharing/lib/source-uses.js';
import { OTTERFLO_SERVER } from '../../sharing/lib/step-places.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import type { Approval } from '../entities/approval.entity.js';
import { cardLines, cardThing, howToChange } from '../lib/card-words.js';
import { ApprovalsService } from './approvals.service.js';

/** The app account or custom plugin a write card is for. */
const accountOf = (card: Approval): string[] => {
  const { id } = (card.plugin?.account ?? {}) as { id?: unknown };
  return typeof id === 'string' ? [id] : [];
};

/**
 * Messages about an approval card (contracts/product-api.md, "What a message is about"): for the
 * person it asks, answered or not, and nobody else, whoever reads the chat the card came from. An
 * agent reads the card as it is now, with what is in it, so telling it counts as using all that its
 * run had used when it asked: what the agent says next may repeat the card.
 */
@Injectable()
export class ApprovalAboutsService {
  constructor(
    kinds: AboutKindsService,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly approvals: ApprovalsService,
    private readonly shareRoots: ShareRootsService,
  ) {
    kinds.set('approval', {
      resolve: (id, person) => this.card(id, person),
      visible: async (items, reader) => {
        const asked = await this.approvals.askedOf(reader.workspaceId, reader.userId, items.map(({ about }) => about.id));
        return items.map(({ about }) => asked.has(about.id));
      },
      tell: (items, person) => this.tell(items, person),
      sentTo: ({ id }, run) => this.approvals.letGo(id, run),
    });
  }

  private async card(id: string, { actor, workspaceId, chat }: AboutPerson): Promise<AboutThing | null> {
    const card = (await this.approvals.ownCards(workspaceId, actor.userId, [id])).get(id.toLowerCase());
    return card ? { id: card.id, name: card.title, uses: await this.usesOf(card, chat.id), said: cardThing(card) } : null;
  }

  private async tell(items: readonly StoredAbout[], { workspaceId, userId }: { workspaceId: string; userId: string }): Promise<Array<AboutTold | null>> {
    const cards = await this.approvals.ownCards(workspaceId, userId, items.map((about) => about.id));
    return items.map((about) => {
      const card = cards.get(about.id);
      return card ? { thing: cardThing(card), more: [...cardLines(card, about.parts), ...howToChange(card)] } : null;
    });
  }

  /**
   * What is in a card: what its run had used up to it (all it used, when the card has no place of its
   * own among that), its task's folder, and its chat when that is another one than `chatId`. A card
   * of an agent on someone's own computer has no run: what its call names.
   */
  private async usesOf(card: Approval, chatId: string): Promise<AboutUses> {
    if (!card.runId) {
      const accounts = accountOf(card);
      if (accounts.length) return { roots: [], sources: [], accounts, chats: [] };
      const use = await this.shareRoots.useOfStep({ workspaceId: card.workspaceId, startedBy: card.requestedFor }, { name: card.tool, server: OTTERFLO_SERVER }, card.input);
      return { roots: use.roots, sources: (use.sources?.uses ?? []).map(useKey), accounts: use.plugins?.accounts ?? [], chats: [] };
    }
    const rows: Array<{ chat_id: string | null; task_root_id: string | null } & AboutUses> = await this.dataSource.query(
      `WITH "used" AS (
         SELECT rr.* FROM "run_roots" rr WHERE rr."run_id" = $1
           AND rr."seq" <= COALESCE((SELECT min(own."seq") FROM "run_roots" own WHERE own."run_id" = $1 AND own."kind" = 'approval' AND own."ref" = $2::text), 2147483647)
       )
       SELECT r."chat_id", t."root_id" AS "task_root_id",
         (SELECT COALESCE(array_agg(DISTINCT u."root"::text), '{}') FROM "used" rr, unnest(rr."roots") AS u("root")) AS "roots",
         (SELECT COALESCE(array_agg(DISTINCT k."key"), '{}') FROM (
            SELECT unnest(rr."sources") AS "key" FROM "used" rr
            UNION SELECT c."source_id"::text || ':' || c."audience_key" || ':' || c."levels_id" FROM "run_source_calls" c WHERE c."run_id" = $1 AND c."created_at" <= $3
          ) k) AS "sources",
         (SELECT COALESCE(array_agg(DISTINCT p."account"::text), '{}') FROM "used" rr, unnest(rr."plugins") AS p("account") WHERE ${ACCOUNT_USE_ROWS}) AS "accounts",
         (SELECT COALESCE(array_agg(DISTINCT c."chat"::text), '{}') FROM "used" rr, unnest(rr."chats") AS c("chat")) AS "chats"
       FROM "runs" r LEFT JOIN "task_ids" t ON r."kind" = 'task' AND t."workspace_id" = r."workspace_id" AND t."task_id" = upper(r."task_id")
       WHERE r."id" = $1`,
      [card.runId, card.id, card.createdAt],
    );
    const used = rows[0] ?? { chat_id: null, task_root_id: null, roots: [], sources: [], accounts: [], chats: [] };
    return {
      roots: [...new Set([...used.roots, ...(used.task_root_id ? [used.task_root_id] : [])])],
      sources: used.sources,
      accounts: [...new Set([...used.accounts, ...accountOf(card)])],
      chats: [...new Set([...used.chats, ...(used.chat_id ? [used.chat_id] : [])])].filter((id) => id !== chatId),
    };
  }
}
