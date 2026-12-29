import { Injectable, Logger } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';
import { AppError } from '../../common/lib/errors.js';
import type { Reader } from '../../sharing/lib/hidden-parts.js';
import type { PluginReader } from '../../sharing/lib/plugin-uses.js';
import type { SourceReader } from '../../sharing/lib/source-uses.js';
import type { Chat } from '../entities/chat.entity.js';
import type { AboutThing, AboutTold, MessageAboutKind, StoredAbout } from '../lib/message-about.js';

/** Who names a thing, and in which chat. */
export interface AboutPerson {
  actor: Actor;
  workspaceId: string;
  chat: Chat;
}

/** Who reads, with what they open, see and may use now, worked out once for a page of messages. */
export interface AboutReader {
  workspaceId: string;
  userId: string;
  roots: Reader;
  sources: SourceReader;
  accounts: PluginReader;
}

/** What a message is about, and whether the reader is the one who sent it, signed in: an API key never reaches what only they open, their Private. */
export interface AboutItem {
  about: StoredAbout;
  own: boolean;
}

/** One kind's rules, from the module that owns it. */
export interface AboutKindRules {
  /**
   * The thing with this id as it is now, for someone who may name it: null, or the module's own 403
   * or 404, when there is none or they can't open it (the two are never told apart). Its name, what
   * decides who sees it later, what telling an agent about it counts as using, and the words the
   * agent reads.
   */
  resolve(id: string, person: AboutPerson): Promise<AboutThing | null>;
  /**
   * For each of these, in order, whether the reader could open it now: one lookup for them all,
   * never one each. False when it can't be told any more (the thing is gone).
   */
  visible(items: readonly AboutItem[], reader: AboutReader): Promise<boolean[]>;
  /**
   * What an agent acting for this person reads for each, when that is more than its kept words or
   * changes after the message was sent, and the team folders it is in now (a thing without a file
   * that lives in one). Null: it isn't there any more. Without it, a thing is told in its kept words.
   */
  tell?(items: readonly StoredAbout[], person: { workspaceId: string; userId: string }): Promise<Array<AboutTold | null>>;
  /**
   * A message about this went to the agent at work, from the run's own person. For a kind the agent
   * may be waiting on (an approval card): it stops waiting, so it reads the message.
   */
  sentTo?(about: StoredAbout, run: { id: string; startedBy: string }): Promise<void>;
}

/**
 * What messages can be about, by kind (contracts/product-api.md, "What a message is about"). The
 * module that owns a kind registers its rules, so the chats and runs modules depend on none of
 * them. A kind nobody registered can't be named, and is hidden from everyone.
 */
@Injectable()
export class AboutKindsService {
  private readonly logger = new Logger(AboutKindsService.name);
  private readonly kinds = new Map<MessageAboutKind, AboutKindRules>();

  set(kind: MessageAboutKind, rules: AboutKindRules): void {
    this.kinds.set(kind, rules);
  }

  has(kind: MessageAboutKind): boolean {
    return this.kinds.has(kind);
  }

  async resolve(kind: MessageAboutKind, id: string, person: AboutPerson): Promise<AboutThing | null> {
    try {
      return (await this.kinds.get(kind)?.resolve(id, person)) ?? null;
    } catch (error) {
      if (error instanceof AppError && (error.code === 'not_found' || error.code === 'forbidden')) return null;
      throw error;
    }
  }

  /** Whether the reader could open each of these now, in order: one lookup per kind among them. */
  async visible(items: readonly AboutItem[], reader: AboutReader): Promise<boolean[]> {
    const seen = items.map(() => false);
    await this.byKind(items, (item) => item.about.kind, async (rules, group, places) => {
      const answers = await rules.visible(group, reader);
      places.forEach((place, at) => (seen[place] = answers[at] === true));
    });
    return seen;
  }

  /**
   * What an agent acting for this person reads for each, in order: its kept words, or its kind's
   * now (a file's have no path yet). Null when there is nothing to tell, or it couldn't be read.
   */
  async tell(items: readonly StoredAbout[], person: { workspaceId: string; userId: string }): Promise<Array<AboutTold | null>> {
    const told: Array<AboutTold | null> = items.map(() => null);
    await this.byKind(items, (item) => item.kind, async (rules, group, places) => {
      const answers = rules.tell ? await rules.tell(group, person) : group.map(({ said, file }) => (said || file ? { thing: said ?? '' } : null));
      places.forEach((place, at) => (told[place] = answers[at] ?? null));
    });
    return told;
  }

  /** The run's own person sent the agent a message about this while it works. */
  async sentTo(about: StoredAbout, run: { id: string; startedBy: string }): Promise<void> {
    await this.kinds.get(about.kind)?.sentTo?.(about, run);
  }

  /** Runs one pass per kind. A kind whose pass fails leaves its things as they start out (hidden, not told), never the page unread. */
  private async byKind<T>(items: readonly T[], kindOf: (item: T) => MessageAboutKind, pass: (rules: AboutKindRules, group: T[], places: number[]) => Promise<void>): Promise<void> {
    const places = new Map<MessageAboutKind, number[]>();
    items.forEach((item, at) => places.set(kindOf(item), [...(places.get(kindOf(item)) ?? []), at]));
    await Promise.all(
      [...places].map(async ([kind, at]) => {
        const rules = this.kinds.get(kind);
        if (!rules) return;
        await pass(rules, at.map((place) => items[place]!), at).catch((error: unknown) => this.logger.warn(`What messages are about (${kind}) could not be read: ${String(error)}`));
      }),
    );
  }
}
