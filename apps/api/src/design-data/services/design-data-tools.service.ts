import { Injectable } from '@nestjs/common';
import { type Binding, type DesignManifest, newId, type ParsedNode } from '@otterflo/design';
import { DesignError, type DesignFiles, type DesignListing, type DesignRef } from '../../design/lib/design-files.js';
import { type DesignToolContext, DesignToolset } from '../../design/lib/design-toolset.js';
import { type DesignToolsOptions, DesignToolsService } from '../../design/services/design-tools.service.js';
import { notFound } from '../../common/lib/errors.js';
import type { SourceScope } from '../../sources/services/sources.service.js';
import { SourcesService } from '../../sources/services/sources.service.js';
import { withActivity } from '../lib/activity.js';
import type { BindInput, DesignDataToolset, UnbindInput } from '../lib/design-data-tools.js';
import { MAX_BINDING_ROWS } from './design-data.service.js';

/** Elements that hold no children, so nothing can be drawn in them. */
const EMPTY = new Set(['img', 'br', 'hr']);

export interface DesignDataToolsOptions extends DesignToolsOptions {
  /** The team folder a task run is kept to: its sources are that folder's only. */
  scope: () => Promise<SourceScope | null>;
}

function findNode(node: ParsedNode, oid: string): ParsedNode | null {
  if (node.oid === oid) return node;
  for (const child of node.children) {
    if (child.type !== 'element') continue;
    const found = findNode(child, oid);
    if (found) return found;
  }
  return null;
}

function usesBinding(node: ParsedNode, id: string): boolean {
  return node.bind === id || node.children.some((child) => child.type === 'element' && usesBinding(child, id));
}

/**
 * design_bind_data and design_unbind for one caller (contracts/design.md): the query is checked as
 * the run's person (or the key's owner) through the data sources' own path, and only its column
 * names and row count come back. The binding goes into design.json (merged on write) and the
 * element gets `data-bind` through the design files' operations, with the design's activity events.
 */
@Injectable()
export class DesignDataToolsService {
  constructor(
    private readonly sources: SourcesService,
    private readonly designTools: DesignToolsService,
  ) {}

  for(options: DesignDataToolsOptions): DesignDataToolset {
    const open = this.designTools.for(options);
    return {
      bind: (input) => this.bind(options, open, input),
      unbind: (input) => this.unbind(open, input),
    };
  }

  /** The element a tool names: inside the artboard, and able to hold the drawing. */
  private async element(files: DesignFiles, listing: DesignListing, artboardRef: string, oid: string) {
    const artboard = await files.findArtboard(listing, artboardRef);
    const node = findNode(artboard.tree.root, oid);
    if (!node) throw new DesignError(404, `No element ${oid} in ${artboard.tree.name ?? artboard.id}. design_get_layers lists them.`);
    if (node === artboard.tree.root) throw new DesignError(400, 'Bind an element inside the artboard, not the artboard itself.');
    return { artboard, node };
  }

  /** Removes a binding from design.json once no element of the design uses it. */
  private async dropIfUnused(files: DesignFiles, design: DesignRef, listing: DesignListing, manifest: DesignManifest, id: string): Promise<string[]> {
    const artboards = await files.readArtboards(listing, manifest);
    if (artboards.some((artboard) => usesBinding(artboard.tree.root, id))) return [];
    const saved = await files.updateManifest(design, (latest) => {
      const bindings = { ...latest.bindings };
      delete bindings[id];
      return { ...latest, bindings };
    });
    return [saved.node.id];
  }

  private async bind(options: DesignDataToolsOptions, open: () => Promise<DesignToolContext>, input: BindInput): Promise<unknown> {
    const context = await open();
    const toolset = new DesignToolset(context);
    toolset.canWrite(input.path);
    const { design, listing, manifest } = await toolset.open(input.path);
    const { artboard, node } = await this.element(context.files, listing, input.artboard, input.oid);
    if (EMPTY.has(node.tag.toLowerCase())) throw new DesignError(400, `${node.label} is an ${node.tag}: bind a frame (a div) instead, sized for the drawing.`);
    if (input.shape !== 'value' && input.shape !== 'table' && !input.fields.label) {
      throw new DesignError(400, `A ${input.shape} binding needs fields.label: the column that names each row.`);
    }

    return withActivity(context, design, { tool: 'design_bind_data', artboard: artboard.id, oids: [input.oid] }, async () => {
      // The query, checked as the person: their audience, the column check and masks, in a runner.
      const { viewer, sources } = await this.sources.forTools(options.actor, options.workspaceId, await options.scope());
      const wanted = input.source.trim();
      const source = sources.find((row) => row.id === wanted) ?? sources.find((row) => row.name.toLowerCase() === wanted.toLowerCase());
      if (!source) throw notFound(`No source named ${input.source} here. Use list_sources to see the ones you can query.`);
      const answer = await this.sources.run(source, this.sources.audienceOf(source, viewer), input.sql, MAX_BINDING_ROWS);
      const columns = answer.columns.map((column) => column.name);
      const lacking = [input.fields.value, input.fields.label].filter((field): field is string => !!field && !columns.includes(field));
      if (lacking.length) {
        throw new DesignError(400, `The query returns no column ${lacking.join(' or ')}. Its columns: ${columns.join(', ') || 'none'}. Alias them with AS, or change fields.`);
      }

      const binding: Binding = {
        source: source.id,
        sql: input.sql,
        shape: input.shape,
        fields: { ...(input.fields.label ? { label: input.fields.label } : {}), value: input.fields.value },
        ...(input.format ? { format: { ...input.format, ...(input.format.currency ? { currency: input.format.currency.toUpperCase() } : {}) } } : {}),
        refresh: input.refresh ?? 'hourly',
        ...(input.title ? { title: input.title } : {}),
      };
      let id = newId(6);
      while (manifest.bindings[id]) id = newId(6);
      // The binding first, so an element never names one the manifest lacks.
      const saved = await context.files.updateManifest(design, (latest) => ({ ...latest, bindings: { ...latest.bindings, [id]: binding } }));
      const edit = await toolset.edit({ path: input.path, artboard: artboard.id }, [{ op: 'attrs', oid: input.oid, attrs: { bind: id } }], () => [input.oid]);
      const changed = [saved.node.id, ...edit.changed];
      if (edit.write.missing.includes(input.oid)) {
        await this.dropIfUnused(context.files, design, listing, saved.manifest, id);
        throw new DesignError(404, `The element ${input.oid} was deleted while it was being bound.`);
      }
      // The binding the element had before goes once nothing else shows it.
      if (node.bind && node.bind !== id) changed.push(...(await this.dropIfUnused(context.files, design, listing, saved.manifest, node.bind)));
      return {
        changed,
        result: {
          binding: id,
          columns,
          rows: answer.rowCount,
          ...(answer.truncated ? { more: `The query returns more than ${MAX_BINDING_ROWS} rows; the design shows the first ${MAX_BINDING_ROWS}.` } : {}),
          next: 'Each viewer sees the values as their audience may. design_screenshot shows the element as a placeholder, never values.',
        },
      };
    });
  }

  private async unbind(open: () => Promise<DesignToolContext>, input: UnbindInput): Promise<unknown> {
    const context = await open();
    const toolset = new DesignToolset(context);
    toolset.canWrite(input.path);
    const { design, listing, manifest } = await toolset.open(input.path);
    const { artboard, node } = await this.element(context.files, listing, input.artboard, input.oid);
    if (!node.bind) return { unbound: false, note: `${node.label} shows no live data.` };
    const previous = node.bind;
    return withActivity(context, design, { tool: 'design_unbind', artboard: artboard.id, oids: [input.oid] }, async () => {
      const edit = await toolset.edit({ path: input.path, artboard: artboard.id }, [{ op: 'attrs', oid: input.oid, attrs: { bind: null } }], () => [input.oid]);
      const changed = [...edit.changed, ...(await this.dropIfUnused(context.files, design, listing, manifest, previous))];
      return { changed, result: { unbound: true, binding: previous } };
    });
  }
}
