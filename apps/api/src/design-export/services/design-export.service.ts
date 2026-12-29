import { Injectable } from '@nestjs/common';
import { brandCss, type BindingResult, type DesignManifest, designDisplayName, fillBindings, parseArtboard } from '@otterflo/design';
import type { Actor } from '../../auth/lib/actor.js';
import { isSignedIn } from '../../auth/lib/looser.js';
import { isPrivateRootId } from '../../chats/lib/chat-files.js';
import { AppError, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { DesignError, type DesignFiles, type DesignListing, type DesignRef, insideDesign, type LoadedArtboard } from '../../design/lib/design-files.js';
import { DesignFilesService, httpError } from '../../design/services/design-files.service.js';
import { DesignDataService } from '../../design-data/services/design-data.service.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import { StoragePublicClient, type StorageSession } from '../../storage/services/storage-public.client.js';
import { type StorageAccess, StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { assetsUsed } from '../lib/assets-used.js';
import { type ExportDesignDto, type ExportedFileDto, MAX_EXPORT_ARTBOARDS, MAX_EXPORT_BYTES } from '../dto/design-export.dto.js';
import { EXTENSIONS, type ExportFormat, exportFileName, freeName, MEDIA_TYPES, safeName } from '../lib/export-names.js';
import { slidesFile } from '../lib/slides.js';
import { artboardSvg, dataUrl, type InlineAsset } from '../lib/svg-export.js';
import { zipFiles } from '../lib/zip.js';
import { RendererClient, type RenderCall, type RenderedImage } from './renderer.client.js';

/** Artboards one render call draws at most: each call must finish within the renderer's 30 s. */
const ARTBOARDS_PER_CALL = 8;
const FONT_TYPES: Record<string, string> = { woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf' };
const MAX_FONT_BYTES = 10 * 1024 * 1024;

/** An artboard ready to draw: sanitized, its bound elements filled. */
interface Drawable {
  id: string;
  name: string;
  html: string;
  width: number;
  height: number | null;
}

/** What the drawing needs besides the artboards: the kit's CSS and fonts, and the assets the artboards use. */
interface Kit {
  css: string;
  /** The same CSS with the font files inlined, for SVG. */
  svgCss: string;
  fonts: RenderCall['fonts'];
}

export type ExportAnswer = { kind: 'file'; name: string; mediaType: string; bytes: Buffer } | { kind: 'saved'; files: ExportedFileDto[] };

const fail = (error: unknown): never => httpError(error);

/**
 * Exports and screenshots (contracts/design.md, "Screenshots and export"). PNG, JPEG, PDF and
 * slides are drawn by the renderer; SVG is written here. Exports draw live values as the caller
 * sees them (DesignDataService); screenshots draw placeholders.
 */
@Injectable()
export class DesignExportService {
  constructor(
    private readonly designs: DesignFilesService,
    private readonly data: DesignDataService,
    private readonly renderer: RendererClient,
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
  ) {}

  // --- the export endpoint -------------------------------------------------------------------

  async export(actor: Actor, workspaceId: string, designNodeId: string, input: ExportDesignDto): Promise<ExportAnswer> {
    const { files, design } = await this.designs.designForActor(actor, workspaceId, designNodeId);
    const listing = await files.list(design).catch(fail);
    const { manifest } = await files.readManifest(listing).catch(fail);
    const all = await files.readArtboards(listing, manifest).catch(fail);
    const chosen = this.choose(all, input.artboards);
    // The folder first: nothing is drawn for a place the caller can't write.
    const folder = input.saveTo ? await this.writableFolder(actor, workspaceId, input.saveTo) : null;

    // Live values as the caller sees them: their audience, masked where they are masked.
    const bound = [...new Set(chosen.flatMap((artboard) => [...artboard.html.matchAll(/data-bind="([a-z0-9]{6})"/g)].map((m) => m[1]!)))].filter((id) => manifest.bindings[id]);
    const results = new Map<string, BindingResult>();
    if (bound.length) {
      const resolved = await this.data.resolve(actor, workspaceId, designNodeId, manifest.bindings, { ids: bound });
      for (const result of resolved.results) results.set(result.id, result as BindingResult);
    }
    const drawables = chosen.map((artboard) => this.drawable(artboard, manifest, results));
    const kit = await this.kit(files, manifest);
    const assets = await this.assets(files, listing, drawables);
    const format = input.format as ExportFormat;
    const scale = input.scale ?? 1;
    const designName = safeName(designDisplayName(design.name), 'Design');

    let outputs: Array<{ name: string; bytes: Buffer }>;
    if (format === 'svg') {
      outputs = drawables.map((d) => ({ name: exportFileName(d.name, 'svg', 1), bytes: Buffer.from(artboardSvg(parseArtboard(d.html, { id: d.id }), assets, kit.svgCss), 'utf8') }));
    } else if (format === 'pdf') {
      const pdf = await this.renderer.pdf({ ...this.call(drawables, assets, kit), scale: 1 });
      outputs = [{ name: `${designName}.pdf`, bytes: pdf }];
    } else {
      const images = await this.draw(drawables, assets, kit, format === 'jpg' ? 'jpeg' : 'png', scale);
      if (format === 'slides') {
        outputs = [{ name: `${designName}.pptx`, bytes: await slidesFile(designName, images.map((image, i) => ({ ...image, name: drawables[i]!.name }))) }];
      } else {
        outputs = images.map((image, i) => ({ name: exportFileName(drawables[i]!.name, EXTENSIONS[format], scale), bytes: image.bytes }));
      }
    }
    const total = outputs.reduce((sum, output) => sum + output.bytes.length, 0);
    if (total > MAX_EXPORT_BYTES) throw new AppError('invalid', 'This export would be larger than 100 MiB. Export fewer artboards, or at a smaller scale.', 413);

    if (folder) return { kind: 'saved', files: await this.save(actor, workspaceId, folder, outputs) };
    if (outputs.length === 1) {
      const only = outputs[0]!;
      return { kind: 'file', name: only.name, mediaType: MEDIA_TYPES[only.name.split('.').pop()!] ?? 'application/octet-stream', bytes: only.bytes };
    }
    const taken = new Set<string>();
    const zipped = zipFiles(outputs.map((output) => ({ name: freeName(output.name, taken), bytes: output.bytes })));
    return { kind: 'file', name: `${designName}.zip`, mediaType: MEDIA_TYPES.zip!, bytes: zipped };
  }

  private choose(all: LoadedArtboard[], ids: string[] | undefined): LoadedArtboard[] {
    if (!ids) {
      if (!all.length) throw invalid('This design has no artboards to export.');
      if (all.length > MAX_EXPORT_ARTBOARDS) throw invalid(`Export at most ${MAX_EXPORT_ARTBOARDS} artboards at once: list the ones you want.`);
      return all;
    }
    const byId = new Map(all.map((artboard) => [artboard.id, artboard]));
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length) throw notFound(`This design has no artboard ${missing.join(', ')}.`);
    return [...new Set(ids)].map((id) => byId.get(id)!);
  }

  /** The caller's own access to the folders, their Private included when they are signed in themselves, as when they read the design. */
  private access(actor: Actor, workspaceId: string): Promise<StorageAccess> {
    return this.storageAccess.issue(actor, workspaceId, undefined, isSignedIn(actor) ? { myFiles: 'write' } : {});
  }

  /** The `saveTo` folder, if the caller can write to it. */
  private async writableFolder(actor: Actor, workspaceId: string, path: string): Promise<StorageNode> {
    const access = await this.access(actor, workspaceId);
    const session = this.storage.withToken(access.token);
    const clean = `/${path.split('/').filter(Boolean).join('/')}`;
    if (clean.split('/').some((segment) => segment === '.' || segment === '..')) throw invalid('Give saveTo as a full path, such as /Marketing/exports.');
    const node = await session.resolve(clean).catch(fail);
    if (!node) throw notFound(`No folder at ${clean} that you can see.`);
    if (node.kind !== 'folder') throw invalid(`${node.path} is a file: saveTo takes a folder.`);
    if (await insideDesign(session, node.path).catch(fail)) throw invalid(`${node.path} is a design or inside one: save the export in a folder beside it.`);
    if (!(await this.mayWrite(session, access, node))) throw forbidden(`You can't save files in ${node.path}.`);
    return node;
  }

  /**
   * Whether files can be added in a folder with this access: by its root, or by something shared with
   * the caller to edit that is the folder or holds it. `*` is every team folder, never a Private.
   */
  private async mayWrite(session: StorageSession, { roots, items = [] }: StorageAccess, folder: StorageNode): Promise<boolean> {
    const actions = roots[folder.rootId] ?? (isPrivateRootId(folder.rootId) ? undefined : roots['*']);
    if (actions) return actions.includes('write');
    for (const item of items) {
      if (item.root !== folder.rootId || !item.actions.includes('write')) continue;
      const shared = item.node === folder.id ? folder : await session.node(item.node).catch(() => null);
      if (shared && `${folder.path}/`.startsWith(`${shared.path}/`)) return true;
    }
    return false;
  }

  /** Writes the files as the caller: a name in use gets " 2" (then " 3"…). */
  private async save(actor: Actor, workspaceId: string, folder: StorageNode, outputs: Array<{ name: string; bytes: Buffer }>): Promise<ExportedFileDto[]> {
    const session = this.storage.withToken((await this.access(actor, workspaceId)).token);
    const listing = await session.list({ under: folder.id, depth: 1, limit: 5000 }).catch(fail);
    const taken = new Set(listing.nodes.map((node) => node.name.toLowerCase()));
    const saved: ExportedFileDto[] = [];
    for (const output of outputs) {
      const extension = output.name.split('.').pop()!;
      for (let attempt = 0; ; attempt++) {
        const name = freeName(output.name, taken);
        try {
          const created = await session.createFile(folder.id, name, output.bytes, MEDIA_TYPES[extension] ?? 'application/octet-stream');
          saved.push({ path: created.node.path, nodeId: created.node.id });
          break;
        } catch (error) {
          // Someone made a file by that name since the listing: take the next.
          if (error instanceof StorageError && error.status === 409 && attempt < 20) continue;
          if (error instanceof StorageError && error.status === 403) throw forbidden(`You can't save files in ${folder.path}.`);
          fail(error);
        }
      }
    }
    return saved;
  }

  // --- drawing -------------------------------------------------------------------------------

  /** An artboard with its bound elements filled: with `results` (an export), else placeholders (a screenshot). */
  private drawable(artboard: LoadedArtboard, manifest: DesignManifest, results: ReadonlyMap<string, BindingResult> | null): Drawable {
    const { tree } = artboard;
    return {
      id: artboard.id,
      name: safeName(tree.name ?? tree.root.label ?? artboard.id, artboard.id),
      html: fillBindings(artboard.html, manifest.bindings, results, { id: artboard.id }),
      width: tree.width ?? 1080,
      height: tree.height,
    };
  }

  /** The brand kit's variables and its font files. A design without a kit draws with none. */
  private async kit(files: DesignFiles, manifest: DesignManifest): Promise<Kit> {
    const read = await files.readKit(manifest).catch(() => null);
    if (!read?.kit) return { css: '', svgCss: '', fonts: [] };
    const kit = read.kit;
    const fonts: RenderCall['fonts'] = [];
    const inlined = new Map<string, string>();
    for (const font of kit.fonts) {
      for (const file of font.files ?? []) {
        const type = FONT_TYPES[file.split('.').pop()?.toLowerCase() ?? ''];
        if (!type || inlined.has(file)) continue;
        const bytes = await files.readKitFile(read.folder, file, MAX_FONT_BYTES);
        if (!bytes) continue;
        fonts.push({ family: font.family, weight: String(font.weight ?? 400), style: 'normal', base64: bytes.toString('base64') });
        inlined.set(file, dataUrl({ bytes, mediaType: type }));
      }
    }
    return { css: brandCss(kit), svgCss: brandCss(kit, { fontUrl: (file) => inlined.get(file) }), fonts };
  }

  /** The design's assets the drawables use. */
  private async assets(files: DesignFiles, listing: DesignListing, drawables: Drawable[]): Promise<Map<string, InlineAsset>> {
    const out = new Map<string, InlineAsset>();
    const names = new Set(drawables.flatMap((d) => [...assetsUsed(d.html)]));
    for (const name of names) {
      if (!listing.assets.has(name)) continue;
      const asset = await files.readAsset(listing, name).catch((error) => (error instanceof DesignError && error.status === 404 ? null : fail(error)));
      if (asset) out.set(name, { bytes: asset.bytes, mediaType: asset.mediaType ?? 'application/octet-stream' });
    }
    return out;
  }

  private call(drawables: Drawable[], assets: ReadonlyMap<string, InlineAsset>, kit: Kit): Omit<RenderCall, 'format' | 'scale'> {
    const used = new Set(drawables.flatMap((d) => [...assetsUsed(d.html)]));
    return {
      artboards: drawables.map((d) => ({ id: d.id, html: d.html, width: d.width, height: d.height })),
      assets: Object.fromEntries([...assets].filter(([name]) => used.has(name)).map(([name, asset]) => [name, asset.bytes.toString('base64')])),
      fonts: kit.fonts,
      css: kit.css,
    };
  }

  /** Images of the drawables, a few artboards per call so each stays within the renderer's time. */
  private async draw(drawables: Drawable[], assets: ReadonlyMap<string, InlineAsset>, kit: Kit, format: 'png' | 'jpeg', scale: number): Promise<RenderedImage[]> {
    const images: RenderedImage[] = [];
    for (let at = 0; at < drawables.length; at += ARTBOARDS_PER_CALL) {
      const batch = drawables.slice(at, at + ARTBOARDS_PER_CALL);
      images.push(...(await this.renderer.images({ ...this.call(batch, assets, kit), format, scale })));
    }
    return images;
  }

  // --- design_screenshot -----------------------------------------------------------------------

  /**
   * A PNG of an artboard or one element, for an agent: bound elements are placeholders, never
   * values. `scale` 0.25 to 2; the longest side is capped at 2,048 px.
   */
  async screenshot(files: DesignFiles, design: DesignRef, input: { artboard: string; oid?: string; scale?: number }): Promise<{ image: RenderedImage; artboard: LoadedArtboard }> {
    const listing = await files.list(design);
    const { manifest } = await files.readManifest(listing);
    const artboard = await files.findArtboard(listing, input.artboard);
    const oid = input.oid && input.oid !== artboard.id ? input.oid : undefined;
    if (oid && !artboard.html.includes(`data-oid="${oid}"`)) {
      throw new DesignError(404, `No element ${oid} in ${artboard.tree.name ?? artboard.id}. design_get_layers lists them.`);
    }
    const drawable = this.drawable(artboard, manifest, null);
    const kit = await this.kit(files, manifest);
    const assets = await this.assets(files, listing, [drawable]);
    const scale = Math.min(2, Math.max(0.25, input.scale ?? 1));
    const [image] = await this.renderer.images({
      ...this.call([drawable], assets, kit),
      artboards: [{ id: drawable.id, html: drawable.html, width: drawable.width, height: drawable.height, ...(oid ? { oid } : {}) }],
      format: 'png',
      scale,
      maxSide: 2048,
    });
    if (!image) throw new DesignError(503, 'The renderer drew nothing. Try again.');
    return { image, artboard };
  }
}
