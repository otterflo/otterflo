import { Injectable, Logger } from '@nestjs/common';
import { type ActionItem, type ActionItemKind, itemKey } from '../../runs/lib/action-notices.js';

/** Who reads a line, in which workspace. */
export interface ItemReader {
  workspaceId: string;
  userId: string;
}

/**
 * One kind's rule, from the module that owns it: the names now of those of these things the reader
 * may open now, by id, in one look for them all. One that is gone, or that they can't open, isn't
 * in the answer, and the two aren't told apart.
 */
export type ItemNames = (ids: readonly string[], reader: ItemReader) => Promise<ReadonlyMap<string, string>>;

/**
 * The things without a file that a run's `action.done` lines are about, a routine say
 * (contracts/chat-sharing.md, "Hidden parts"). Their names are never stored: each reader gets them as
 * they read, or a hidden line. The module that owns a kind registers its rule here, so the runs
 * module depends on none of them. A kind without a rule, or whose rule fails, is hidden from everyone.
 */
@Injectable()
export class ActionItemsService {
  private readonly logger = new Logger(ActionItemsService.name);
  private readonly kinds = new Map<ActionItemKind, ItemNames>();

  set(kind: ActionItemKind, names: ItemNames): void {
    this.kinds.set(kind, names);
  }

  /** The names of these things that this reader may see now, by `itemKey`: one look per kind among them. */
  async names(items: readonly Pick<ActionItem, 'kind' | 'id'>[], reader: ItemReader): Promise<Map<string, string>> {
    const byKind = new Map<ActionItemKind, Set<string>>();
    for (const { kind, id } of items) byKind.set(kind, (byKind.get(kind) ?? new Set()).add(id));
    const found = new Map<string, string>();
    await Promise.all(
      [...byKind].map(async ([kind, ids]) => {
        try {
          const names = await this.kinds.get(kind)?.([...ids], reader);
          for (const [id, name] of names ?? []) found.set(itemKey({ kind, id }), name);
        } catch (error) {
          this.logger.warn(`The names of what a run's lines are about (${kind}) could not be read: ${String(error)}`);
        }
      }),
    );
    return found;
  }
}
