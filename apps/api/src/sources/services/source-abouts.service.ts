import { Injectable } from '@nestjs/common';
import type { AboutThing, AboutTold, StoredAbout } from '../../chats/lib/message-about.js';
import { type AboutItem, AboutKindsService, type AboutPerson, type AboutReader } from '../../chats/services/about-kinds.service.js';
import { nameInQuotes } from '../../common/lib/quoted-text.js';
import { levelsFor, type SeenLevels, useKey, usesOfKeys, useWith } from '../../sharing/lib/source-uses.js';
import { SourceUsesService } from '../../sharing/services/source-uses.service.js';
import { SourcesService } from './sources.service.js';

/** A table's id in a message: its source's, a slash, and its schema and name as SQL names it. */
const tableRef = (table: { schema: string; name: string }) => `${table.schema}.${table.name}`;

/** An id of a `table`, apart at its first slash: a table's own name may have more. */
function splitTableId(id: string): { sourceId: string; ref: string } {
  const at = id.indexOf('/');
  return at < 0 ? { sourceId: id, ref: '' } : { sourceId: id.slice(0, at), ref: id.slice(at + 1) };
}

/** The table someone names: by schema and name, else in any case, else by its name alone when one table has it. */
function tableNamed<T extends { schema: string; name: string }>(tables: readonly T[], ref: string): T | null {
  const lower = ref.toLowerCase();
  const alone = tables.filter((table) => table.name === ref);
  return tables.find((table) => tableRef(table) === ref) ?? tables.find((table) => tableRef(table).toLowerCase() === lower) ?? (alone.length === 1 ? alone[0]! : null);
}

/**
 * Messages about a data source or a table of one (contracts/product-api.md, "What a message is
 * about"): for who can query it, and a table for those whose audience sees a column of it. What was
 * pointed at may quote rows, so it shows only to readers whose levels are at least as open as its
 * sender's were (contracts/chat-sharing.md, "Hidden parts").
 */
@Injectable()
export class SourceAboutsService {
  constructor(
    kinds: AboutKindsService,
    private readonly sources: SourcesService,
    private readonly uses: SourceUsesService,
  ) {
    kinds.set('database', {
      resolve: (id, person) => this.thing(id, null, person),
      visible: (items, reader) => this.visible(items, reader, (about) => about.id),
      tell: (items, person) => this.tell(items, person, (about) => about.id),
    });
    kinds.set('table', {
      resolve: (id, person) => {
        const { sourceId, ref } = splitTableId(id);
        return this.thing(sourceId, ref, person);
      },
      visible: (items, reader) => this.visible(items, reader, (about) => splitTableId(about.id).sourceId),
      tell: (items, person) => this.tell(items, person, (about) => splitTableId(about.id).sourceId),
    });
  }

  private async thing(sourceId: string, ref: string | null, { actor, workspaceId }: AboutPerson): Promise<AboutThing | null> {
    const { source, viewer } = await this.sources.readable(actor, sourceId);
    const rootId = viewer.teams.get(source.teamId)?.rootId;
    if (source.workspaceId !== workspaceId || !rootId) return null;
    const audience = this.sources.audienceOf(source, viewer);
    const levels = levelsFor(source, audience?.id ?? null);
    /** A look as its sender's audience, kept with its levels as a query's is. */
    const looked = async (seen: SeenLevels) => {
      const use = useWith(source.id, audience?.id ?? null, seen);
      await this.uses.remember([use]);
      return { roots: [rootId], sources: [useKey(use)] };
    };
    const said = `the data source ${nameInQuotes(source.name)} (id ${source.id})`;
    if (ref === null) return { id: source.id, name: source.name, uses: await looked(levels), said };
    const table = tableNamed(this.sources.describe(source, audience).tables, ref);
    if (!table) return null;
    return {
      id: `${source.id}/${tableRef(table)}`,
      name: table.schema === (source.schemas[0] ?? 'public') ? table.name : tableRef(table),
      uses: await looked({ [table.schema]: { [table.name]: levels[table.schema]?.[table.name] ?? {} } }),
      said: `the table ${nameInQuotes(tableRef(table))} of ${said}`,
    };
  }

  /** Their kept words, with the team folder each source is in now. */
  private async tell(items: readonly StoredAbout[], person: { workspaceId: string; userId: string }, sourceOf: (about: StoredAbout) => string): Promise<Array<AboutTold | null>> {
    const seen = await this.sources.seen(person.workspaceId, person.userId, items.map(sourceOf));
    return items.map((about) => {
      const source = seen.get(sourceOf(about));
      return source && about.said ? { thing: about.said, roots: [source.rootId] } : null;
    });
  }

  private async visible(items: readonly AboutItem[], reader: AboutReader, sourceOf: (about: StoredAbout) => string): Promise<boolean[]> {
    const seen = await this.sources.seen(reader.workspaceId, reader.userId, items.map(({ about }) => sourceOf(about)));
    return items.map(({ about }) => {
      const source = seen.get(sourceOf(about));
      if (!source || !about.uses.roots.every((root) => reader.roots.canOpen(root))) return false;
      if (about.kind === 'table' && !source.tables.some((table) => tableRef(table) === splitTableId(about.id).ref)) return false;
      if (!about.parts.length) return true;
      const looks = usesOfKeys(about.uses.sources);
      return looks.length > 0 && looks.every((look) => reader.sources.canSee(look));
    });
  }
}
