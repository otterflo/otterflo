// What the MCP design tools do (contracts/design.md, "Agents: the design tools"), as one person and
// agent: reads and writes go through DesignFiles with their storage token (a task run's reaches its
// team's folder only), writes through applyOps, and each call tells the design's activity stream.
// Framework-free.
import { guardRefusal, type WriteGuard } from '../../mcp/lib/workspace-files.js';
import {
  applyOps,
  ARTBOARD_GAP,
  ARTBOARDS_FOLDER,
  assetSrc,
  type BrandKit,
  type BrandWarning,
  checkBrand,
  type DesignManifest,
  type DesignOp,
  fontStack,
  newId,
  type ParsedArtboard,
  type ParsedNode,
  PRESETS,
  type Removal,
  roleColors,
  manifestKind,
  sanitizeArtboard,
  serializeNode,
} from '@otterflo/design';
import { linksFrom, type WorkspaceLinksSource } from '../../common/lib/app-links.js';
import { readIcon } from '../../item-icons/lib/icon-value.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import type { DesignEvent, Who } from './design-events.js';
import { type BrandKitRead, cleanPath, DesignError, type DesignFiles, type DesignListing, type DesignRef, kindProblem, type LoadedArtboard } from './design-files.js';
import { type DesignKindId, kindNextStep } from './kind-starters.js';

/** Who is calling, and where events go. */
export interface DesignToolContext {
  files: DesignFiles;
  workspaceId: string;
  agent: Who;
  person: Who;
  runId: string | null;
  /** A run kept to one folder (onboarding's) changes designs there only. */
  writeScope: string | null;
  /** A helper's scope, and a lead's helpers' held paths (contracts/agent-swarms.md, "Scope"): null for other callers. */
  writeGuard?: WriteGuard | null;
  publish(designNodeId: string, event: DesignEvent): Promise<void>;
  /** A data source's name, for bindings (never its values). */
  sourceName?(sourceId: string): Promise<string | null>;
  /** The design's page in the app (`url` in design_create and design_get_info), so an agent can link it. */
  links?: WorkspaceLinksSource;
  /** The tasks linked to a design that the person can see (contracts/icons-and-design-links.md), for design_get_info. */
  linkedTasks?(design: { nodeId: string; path: string; rootId: string }): Promise<Array<{ id: string; title: string; status: string | null }>>;
}

/** Properties a bare number means as it is; for every other property a number is px. */
const UNITLESS = new Set(['opacity', 'z-index', 'font-weight', 'line-height', 'flex', 'flex-grow', 'flex-shrink', 'order', 'fill-opacity', 'stroke-opacity', 'stop-opacity', 'aspect-ratio', '-webkit-line-clamp', 'line-clamp', 'scale']);

/** An update_styles value as CSS: numbers are px unless the property takes a bare number. */
export function cssValue(property: string, value: string | number | null): string | null {
  if (value === null) return null;
  if (typeof value === 'number') {
    const kebab = property.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
    return UNITLESS.has(kebab) ? String(value) : `${value}px`;
  }
  return value;
}

/** Every element by oid, with its parent's oid. */
function indexOf(tree: ParsedArtboard): Map<string, { node: ParsedNode; parent: string | null }> {
  const out = new Map<string, { node: ParsedNode; parent: string | null }>();
  const walk = (node: ParsedNode, parent: string | null) => {
    out.set(node.oid, { node, parent });
    for (const child of node.children) if (child.type === 'element') walk(child, node.oid);
  };
  walk(tree.root, null);
  return out;
}

/** The oids inside each of `oids` (themselves included). */
function within(tree: ParsedArtboard, oids: Iterable<string>): Set<string> {
  const out = new Set<string>();
  const index = indexOf(tree);
  const add = (node: ParsedNode) => {
    out.add(node.oid);
    for (const child of node.children) if (child.type === 'element') add(child);
  };
  for (const oid of oids) {
    const found = index.get(oid);
    if (found) add(found.node);
  }
  return out;
}

const firstText = (node: ParsedNode): string => {
  const text = node.children
    .map((child) => (child.type === 'text' ? child.text : child.tag === 'br' ? ' ' : firstText(child)))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
};

/** The layer tree as an indented outline: `oid kind "name": text`. */
export function layerOutline(node: ParsedNode, depth: number, indent = 0): string[] {
  const text = node.kind === 'text' ? firstText(node) : '';
  const line = `${'  '.repeat(indent)}${node.oid} ${node.kind} "${node.label}"${node.bind ? ` bind=${node.bind}` : ''}${text && text !== node.label ? `: ${text}` : ''}`;
  const children = node.children.filter((child): child is ParsedNode => child.type === 'element');
  if (!children.length || node.kind === 'text') return [line];
  if (depth <= 0) return [`${line} (+${children.length} inside)`];
  return [line, ...children.flatMap((child) => layerOutline(child, depth - 1, indent + 1))];
}

/** A summary of an artboard for design_get_info. */
function artboardInfo(artboard: LoadedArtboard) {
  const { tree } = artboard;
  return {
    id: artboard.id,
    name: tree.name ?? tree.root.label,
    file: `${ARTBOARDS_FOLDER}/${artboard.node.name}`,
    preset: tree.preset,
    x: tree.x,
    y: tree.y,
    width: tree.width,
    height: tree.height ?? (tree.root.styles.height === 'auto' ? 'auto' : (tree.root.styles.height ?? null)),
    elements: tree.elementCount,
    version: artboard.version,
    ...(artboard.removed.length ? { unsanitized: `${artboard.removed.length} thing(s) in the file would be removed; design_check lists them` } : {}),
  };
}

/** The kit for agents: each token with the variable to style with. */
function kitInfo(read: BrandKitRead) {
  if (!read.kit) return { folder: read.folder, found: false, problem: read.problem, voice: read.voice };
  const kit = read.kit;
  const roles = roleColors(kit);
  return {
    folder: read.folder,
    found: true,
    name: kit.name,
    colors: kit.colors.map((c) => ({
      id: c.id,
      name: c.name,
      value: c.value,
      ...(c.role ? { role: c.role } : {}),
      variable: c.role && roles[c.role]?.id === c.id ? `var(--brand-${c.role})` : `var(--brand-color-${c.id})`,
    })),
    fonts: kit.fonts.map((f) => ({ id: f.id, name: f.name, family: f.family, weight: f.weight, sizes: f.sizes, variable: `var(--brand-font-${f.id})`, stack: fontStack(f.family) })),
    radii: kit.radii.map((r) => ({ id: r.id, name: r.name, value: r.value, variable: `var(--brand-radius-${r.id})` })),
    logos: kit.logos,
    voice: read.voice ? `${read.folder}/brand.md` : null,
  };
}

/** Warnings for the elements a call touched (and what is inside them). */
function brandFor(tree: ParsedArtboard, kit: BrandKit | null, oids: Iterable<string>): BrandWarning[] {
  if (!kit) return [];
  const touched = within(tree, oids);
  return checkBrand(tree, kit).filter((warning) => touched.has(warning.oid));
}

/** The design tools for one caller. Each method is one tool; the MCP layer (design-tools.ts) wraps them with activity events. */
export class DesignToolset {
  private kits = new Map<string, Promise<BrandKitRead>>();

  constructor(readonly context: DesignToolContext) {}

  private get files(): DesignFiles {
    return this.context.files;
  }

  /** `url`: the design's page in the app, or nothing without links. */
  private async urlOf(design: DesignRef): Promise<{ url?: string }> {
    const links = await linksFrom(this.context.links);
    return links ? { url: links.file(design.node) } : {};
  }

  /** The kit a manifest names, read once per request. */
  kit(manifest: DesignManifest | null): Promise<BrandKitRead> {
    const folder = typeof manifest?.brandKit === 'string' ? manifest.brandKit : '';
    let read = this.kits.get(folder);
    if (!read) this.kits.set(folder, (read = this.files.readKit(manifest)));
    return read;
  }

  /** A run kept to one folder writes inside it only; a helper inside its scope; a lead outside its working helpers'. */
  async canWrite(path: string): Promise<void> {
    const scope = this.context.writeScope;
    if (scope && !cleanPath(path).toLowerCase().startsWith(`${scope.toLowerCase()}/`)) {
      throw new DesignError(403, `This run can only change files in ${scope}.`);
    }
    // A design's files change in place, never with a baseVersion: a helper's shared files are never designs.
    const refusal = this.context.writeGuard ? await guardRefusal(this.context.writeGuard, cleanPath(path), { kind: 'other' }) : null;
    if (refusal) throw new DesignError(403, refusal.message);
  }

  /**
   * A design to work on. The tools that read or change artboards work on HTML designs only: a CAD
   * model or a circuit board answers what to do instead (contracts/design.md, "Kinds"), unless
   * `kinds` lets it through (design_get_info).
   */
  async open(path: string, options: { kinds?: boolean } = {}): Promise<{ design: DesignRef; listing: DesignListing; manifest: DesignManifest; manifestNode: StorageNode | null }> {
    const design = await this.files.resolve(path);
    const listing = await this.files.list(design);
    const { manifest, node } = await this.files.readManifest(listing);
    const problem = options.kinds ? null : kindProblem(design.path, manifest);
    if (problem) throw new DesignError(400, problem);
    return { design, listing, manifest, manifestNode: node };
  }

  // --- design_create -----------------------------------------------------------------------

  async create(input: { path: string; template?: string; kind?: 'ui' | DesignKindId }) {
    const path = cleanPath(input.path);
    await this.canWrite(path);
    const segments = path.split('/').filter(Boolean);
    if (segments.length < 2) throw new DesignError(400, 'Give the path of the new design inside a team folder, such as /Marketing/Projects/Spring launch/Social posts.');
    const name = segments.pop()!;
    const made = await this.files.createDesign({ folder: `/${segments.join('/')}`, name, template: input.template ?? null, kind: input.kind ?? 'ui', createFolders: true });
    const changed = [made.design.node.id, made.manifestNode.id, ...made.artboards.map((a) => a.node.id), ...made.files.map((file) => file.node.id)];
    if (made.kind !== 'ui') {
      // A CAD model or a circuit board: its files, and what to do with them (contracts/design.md, "Kinds").
      return {
        design: made.design,
        changed,
        result: {
          path: made.design.path,
          ...(await this.urlOf(made.design)),
          kind: made.kind,
          files: ['design.json', ...made.files.map((file) => file.name)],
          next: kindNextStep(made.kind, made.design.path),
        },
      };
    }
    const kit = made.kit!;
    return {
      design: made.design,
      changed,
      result: {
        path: made.design.path,
        ...(await this.urlOf(made.design)),
        artboards: made.artboards.map(artboardInfo),
        brandKit: kit.kit ? { folder: kit.folder, found: true } : { folder: kit.folder, found: false, problem: kit.problem },
        next: 'Read design_get_info for the kit, then change the text and layout with design_write_html, design_update_styles and design_set_text.',
      },
    };
  }

  // --- reads -------------------------------------------------------------------------------

  async getInfo(input: { path: string }) {
    const { design, listing, manifest } = await this.open(input.path, { kinds: true });
    const kind = manifestKind(manifest);
    if (kind !== 'ui') {
      // A CAD model or a circuit board: what it is, and what to do with it. Its files are read with read_file.
      const files = await this.files.storage.list({ under: design.node.id, depth: 1, limit: 200 }).catch(() => ({ nodes: [] as StorageNode[] }));
      return {
        design,
        result: {
          path: design.path,
          ...(await this.urlOf(design)),
          kind: kind === 'unknown' ? String(manifest.kind) : kind,
          files: files.nodes.filter((node) => node.parentId === design.node.id).map((node) => (node.kind === 'folder' ? `${node.name}/` : node.name)),
          next: kind === 'unknown' ? kindProblem(design.path, manifest) : kindNextStep(kind, design.path),
        },
      };
    }
    const [artboards, kit] = await Promise.all([this.files.readArtboards(listing, manifest), this.kit(manifest)]);
    const bindings = await Promise.all(
      Object.entries(manifest.bindings).map(async ([id, binding]) => ({
        id,
        source: binding.source,
        sourceName: (await this.context.sourceName?.(binding.source).catch(() => null)) ?? null,
        shape: binding.shape,
        fields: binding.fields,
        ...(binding.title ? { title: binding.title } : {}),
        refresh: binding.refresh,
      })),
    );
    // Only tasks in the design's own team folder: the step is placed there (contracts/chat-sharing.md, "Hidden parts").
    const tasks = (await this.context.linkedTasks?.({ nodeId: design.node.id, path: design.path, rootId: design.node.rootId }).catch(() => [])) ?? [];
    const icon = readIcon(manifest.icon);
    return {
      design,
      result: {
        path: design.path,
        ...(await this.urlOf(design)),
        // Set by people only (contracts/icons-and-design-links.md).
        ...(icon ? { icon } : {}),
        ...(tasks.length ? { tasks } : {}),
        template: manifest.template ?? null,
        artboards: artboards.map(artboardInfo),
        brandKit: kitInfo(kit),
        bindings,
        assets: [...listing.assets.entries()].map(([name, node]) => ({ name, size: node.size ?? null, src: assetSrc(name) })),
      },
    };
  }

  async getLayers(input: { path: string; artboard: string; oid?: string; depth?: number }) {
    const { design, listing } = await this.open(input.path);
    const artboard = await this.files.findArtboard(listing, input.artboard);
    const start = input.oid ? indexOf(artboard.tree).get(input.oid)?.node : artboard.tree.root;
    if (!start) throw new DesignError(404, `No element ${input.oid} in ${artboard.tree.name ?? artboard.id}. design_get_layers without oid lists them all.`);
    const { tree } = artboard;
    return {
      design,
      artboard,
      result: {
        meta: { artboard: artboard.id, name: tree.name, width: tree.width, height: tree.height, version: artboard.version, elements: tree.elementCount },
        outline: layerOutline(start, Math.min(Math.max(input.depth ?? 12, 1), 50)).join('\n'),
      },
    };
  }

  async getHtml(input: { path: string; artboard: string; oid?: string }) {
    const { design, listing } = await this.open(input.path);
    const artboard = await this.files.findArtboard(listing, input.artboard);
    if (!input.oid || input.oid === artboard.id) {
      return { design, artboard, result: { meta: { artboard: artboard.id, version: artboard.version }, html: artboard.html } };
    }
    const node = indexOf(artboard.tree).get(input.oid)?.node;
    if (!node) throw new DesignError(404, `No element ${input.oid} in ${artboard.tree.name ?? artboard.id}.`);
    return { design, artboard, result: { meta: { artboard: artboard.id, oid: node.oid, version: artboard.version }, html: serializeNode(node) } };
  }

  async check(input: { path: string; artboard?: string }) {
    const { design, listing, manifest } = await this.open(input.path);
    const artboards = input.artboard ? [await this.files.findArtboard(listing, input.artboard)] : await this.files.readArtboards(listing, manifest);
    const kit = await this.kit(manifest);
    return {
      design,
      result: {
        brandKit: kit.kit ? { folder: kit.folder, found: true } : { folder: kit.folder, found: false, problem: kit.problem },
        artboards: artboards.map((artboard) => {
          const preset = artboard.tree.preset ? PRESETS[artboard.tree.preset] : undefined;
          const { width, height } = artboard.tree;
          const mismatch = preset && (width !== preset.width || (height !== null && height !== preset.height));
          return {
            id: artboard.id,
            name: artboard.tree.name,
            brand: checkBrand(artboard.tree, kit.kit),
            size: mismatch ? { preset: preset.id, expected: { width: preset.width, height: preset.height }, actual: { width, height } } : null,
            removed: artboard.removed,
          };
        }),
      },
    };
  }

  // --- writes ------------------------------------------------------------------------------

  /** Applies operations to one artboard (with retries on conflict) and answers the brand warnings for `touched`. */
  async edit(
    input: { path: string; artboard: string },
    ops: DesignOp[] | ((artboard: LoadedArtboard) => DesignOp[]),
    touched: (result: { created: string[] }) => string[],
  ) {
    await this.canWrite(input.path);
    const { design, listing, manifest } = await this.open(input.path);
    const artboard = await this.files.findArtboard(listing, input.artboard);
    const write = await this.files.writeArtboard(artboard.id, artboard.node, ops);
    const changed = write.unchanged ? [] : [write.artboard.node.id];
    // A renamed artboard's file is renamed with it (contracts/design.md, "Marked by design.json").
    if (!write.unchanged && write.artboard.tree.name !== artboard.tree.name) {
      const all = (await this.files.readArtboards(listing, manifest)).map((each) => (each.id === write.artboard.id ? write.artboard : each));
      const named = await this.files.nameArtboardFiles(listing, all, { only: write.artboard.id });
      changed.push(...named.renamed.map((node) => node.id), ...(named.manifestNode ? [named.manifestNode.id] : []));
      write.artboard.node = listing.artboards.get(write.artboard.id) ?? write.artboard.node;
    }
    const kit = await this.kit(manifest);
    return {
      design,
      artboard: write.artboard,
      write,
      changed,
      brand: brandFor(write.artboard.tree, kit.kit, touched(write)),
    };
  }

  /** Where a new artboard goes without x and y: 120 px to the right of the rightmost one. */
  private async nextPlace(listing: DesignListing, manifest: DesignManifest): Promise<{ x: number; y: number }> {
    const artboards = await this.files.readArtboards(listing, manifest);
    let place = { x: 0, y: 0 };
    let right = -Infinity;
    for (const a of artboards) {
      const edge = a.tree.x + (a.tree.width ?? 0);
      if (edge > right) {
        right = edge;
        place = { x: edge + ARTBOARD_GAP, y: a.tree.y };
      }
    }
    return place;
  }

  async createArtboard(input: { path: string; name: string; width?: number; height?: number | 'auto'; x?: number; y?: number; preset?: string; html?: string }) {
    await this.canWrite(input.path);
    const preset = input.preset ? PRESETS[input.preset] : undefined;
    if (input.preset && !preset && !/^[a-z0-9-]{1,40}$/.test(input.preset)) throw new DesignError(400, 'A preset is an id such as instagram-post.');
    const width = input.width ?? preset?.width;
    const height = input.height ?? preset?.height;
    if (!width || !height) throw new DesignError(400, `Give width and height in px, or a preset (${Object.keys(PRESETS).join(', ')}).`);
    const { design, listing, manifest, manifestNode } = await this.open(input.path);
    const place = input.x !== undefined && input.y !== undefined ? { x: input.x, y: input.y } : await this.nextPlace(listing, manifest);
    const id = newId(8);
    const name = input.name.replace(/"/g, '');
    const shell =
      `<div data-artboard data-name="${name.replace(/&/g, '&amp;').replace(/</g, '&lt;')}"${input.preset ? ` data-preset="${input.preset}"` : ''} data-x="${Math.round(input.x ?? place.x)}" data-y="${Math.round(input.y ?? place.y)}" ` +
      `style="width: ${width}px; height: ${height === 'auto' ? 'auto' : `${height}px`}; position: relative; overflow: hidden; background: var(--brand-background, #FFFFFF);"></div>`;
    const base = sanitizeArtboard(shell, { id, ids: 'fresh' }).html;
    const filled = input.html ? applyOps(base, [{ op: 'insert', parent: id, html: input.html }], { id }) : { html: base, created: [], missing: [], removed: [] as Removal[] };
    const { artboard, fileName } = await this.files.createArtboard(listing, id, filled.html);
    const saved = await this.files.updateManifest(design, (current) => ({
      ...current,
      order: [...current.order.filter((o) => o !== id), id],
      files: { ...current.files, [id]: fileName },
    }));
    const kit = await this.kit(manifest);
    return {
      design,
      artboard,
      changed: [artboard.node.id, saved.node.id, ...(manifestNode && manifestNode.id !== saved.node.id ? [manifestNode.id] : [])],
      result: {
        artboard: artboardInfo(artboard),
        created: filled.created,
        removed: filled.removed,
        brand: brandFor(artboard.tree, kit.kit, filled.created),
      },
    };
  }

  /** Copies whole artboards (design_duplicate_nodes on a root). */
  async copyArtboard(input: { path: string; artboard: string }) {
    await this.canWrite(input.path);
    const { design, listing, manifest } = await this.open(input.path);
    const source = await this.files.findArtboard(listing, input.artboard);
    const place = await this.nextPlace(listing, manifest);
    const id = newId(8);
    const renamed = applyOps(source.html, [{ op: 'attrs', oid: source.id, attrs: { name: `${source.tree.name ?? 'Artboard'} copy`, x: place.x, y: place.y } }], { id: source.id });
    // The copy's own id; element ids stay as they are (they're per artboard).
    const html = renamed.html.replace(`data-oid="${source.id}"`, `data-oid="${id}"`);
    const { artboard, fileName } = await this.files.createArtboard(listing, id, html);
    const saved = await this.files.updateManifest(design, (current) => {
      const order = current.order.filter((o) => o !== id);
      const at = order.indexOf(source.id);
      order.splice(at >= 0 ? at + 1 : order.length, 0, id);
      return { ...current, order, files: { ...current.files, [id]: fileName } };
    });
    return { design, artboard, changed: [artboard.node.id, saved.node.id] };
  }

  /** Deletes whole artboards (design_delete_nodes on a root). */
  async deleteArtboard(input: { path: string; artboard: string }) {
    await this.canWrite(input.path);
    const { design, listing } = await this.open(input.path);
    const artboard = await this.files.findArtboard(listing, input.artboard);
    const node = await this.files.deleteArtboard(listing, artboard.id);
    const saved = await this.files.updateManifest(design, (current) => {
      const { [artboard.id]: _gone, ...files } = current.files ?? {};
      return { ...current, order: current.order.filter((o) => o !== artboard.id), ...(current.files ? { files } : {}) };
    });
    return { design, artboard, changed: [node.id, saved.node.id] };
  }

  async addAsset(input: { path: string; name: string; from?: string; svg?: string; base64?: string }) {
    await this.canWrite(input.path);
    const sources = [input.from, input.svg, input.base64].filter((value) => value !== undefined);
    if (sources.length !== 1) throw new DesignError(400, 'Give exactly one of from (a workspace file), svg (SVG markup) or base64 (the bytes).');
    let bytes: Buffer;
    if (input.from !== undefined) bytes = (await this.files.readFile(input.from)).bytes;
    else if (input.svg !== undefined) {
      if (!/<svg[\s>]/i.test(input.svg)) throw new DesignError(400, 'svg must be SVG markup, starting with <svg.');
      if (!input.name.toLowerCase().endsWith('.svg')) throw new DesignError(400, 'Name an SVG asset with .svg at the end.');
      bytes = Buffer.from(input.svg, 'utf8');
    } else {
      const text = input.base64!.replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
      if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(text)) throw new DesignError(400, 'base64 must be the file\'s bytes in base64.');
      bytes = Buffer.from(text, 'base64');
    }
    checkImageBytes(input.name, bytes);
    const { design, listing } = await this.open(input.path);
    const added = await this.files.addAsset(listing, input.name, bytes);
    return { design, changed: [added.node.id], result: { src: assetSrc(added.name), name: added.name, size: bytes.length } };
  }
}

const SIGNATURES: Array<[RegExp, (bytes: Buffer) => boolean]> = [
  [/\.png$/i, (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  [/\.jpe?g$/i, (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  [/\.gif$/i, (b) => b.subarray(0, 4).toString('latin1') === 'GIF8'],
  [/\.webp$/i, (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP'],
  [/\.svg$/i, (b) => /<svg[\s>]/i.test(b.subarray(0, 4096).toString('utf8'))],
];

/** The bytes must be the image type the name says. */
export function checkImageBytes(name: string, bytes: Buffer): void {
  const signature = SIGNATURES.find(([pattern]) => pattern.test(name));
  if (!signature) throw new DesignError(400, 'Assets are PNG, JPEG, GIF, WebP or SVG: name the file with one of those extensions.');
  if (!signature[1](bytes)) throw new DesignError(400, `The bytes aren't a ${name.split('.').pop()!.toUpperCase()} image.`);
}

/** Operations an agent's oid list names: the root's oid is an artboard action, the rest element operations. */
export function splitRoot(oids: string[], rootId: string): { root: boolean; elements: string[] } {
  const elements = [...new Set(oids)].filter((oid) => oid !== rootId);
  return { root: oids.includes(rootId), elements };
}
