// The MCP design tools (contracts/design.md, "Agents: the design tools"), modeled on Paper's own
// MCP. They are registered beside the file tools (src/mcp/lib/mcp-server.ts), so a run's rules gate
// them like any other. Each call tells the design's activity stream: `started`, then `done` or
// `failed`, and `design.changed` after a write. Framework-free.
import { Logger } from '@nestjs/common';
import type { McpServer, RegisteredTool } from '@modelcontextprotocol/server';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { DesignOpError, type DesignOp, isArtboardId, TEMPLATES } from '@otterflo/design';
import { z } from 'zod';
import { AppError } from '../../common/lib/errors.js';
import { ToolError } from '../../mcp/lib/paths.js';
import type { ActivityStatus } from './design-events.js';
import { DesignError, type DesignRef } from './design-files.js';
import { cssValue, type DesignToolContext, DesignToolset, splitRoot } from './design-toolset.js';

const logger = new Logger('DesignTools');

/** The design tools this file registers: the read tools join the `read` group, the rest `design` (tool-catalog.ts). */
export const DESIGN_READ_TOOLS = ['design_get_info', 'design_get_layers', 'design_get_html', 'design_check'] as const;
export const DESIGN_WRITE_TOOLS = [
  'design_create',
  'design_create_artboard',
  'design_write_html',
  'design_update_styles',
  'design_set_text',
  'design_rename_nodes',
  'design_move_nodes',
  'design_duplicate_nodes',
  'design_delete_nodes',
  'design_add_asset',
] as const;
export const DESIGN_TOOL_NAMES = [...DESIGN_READ_TOOLS, ...DESIGN_WRITE_TOOLS] as const;

const json = (value: unknown) => ({ type: 'text' as const, text: JSON.stringify(value, null, 2) });

/** What a tool's work answers: the design it worked on, what to tell the stream, and the result. */
interface Outcome {
  design?: DesignRef;
  artboard?: string | null;
  /** Oids for `done`: the new or changed elements. */
  oids?: string[];
  /** File node ids the call changed, for `design.changed`. */
  changed?: string[];
  content: CallToolResult['content'];
}

interface Call {
  tool: string;
  path: string;
  artboard?: string;
  /** The elements the call is about to touch, for `started`. */
  oids?: string[];
  /** design_create: there is no design to tell before it exists. */
  noStart?: boolean;
}

/** What a tool call that failed tells the agent: a problem it can fix in its own words, anything else logged. */
export function problemText(error: unknown): string {
  if (error instanceof DesignError || error instanceof DesignOpError || error instanceof ToolError || error instanceof AppError) return error.message;
  logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  return 'Something went wrong. Try again.';
}

/** Runs a design tool with its activity events. Problems the agent can fix come back as tool errors. */
async function run(open: () => Promise<DesignToolContext>, call: Call, work: (tools: DesignToolset) => Promise<Outcome>): Promise<CallToolResult> {
  let context: DesignToolContext | null = null;
  let design: DesignRef | null = null;
  const tell = async (status: ActivityStatus, artboard: string | null, oids: string[], error?: string) => {
    if (!context || !design) return;
    await context.publish(design.node.id, {
      type: 'design.activity',
      designNodeId: design.node.id,
      artboard,
      oids,
      tool: call.tool,
      status,
      agent: context.agent,
      person: context.person,
      runId: context.runId,
      at: new Date().toISOString(),
      ...(error ? { error } : {}),
    });
  };
  const given = call.artboard && isArtboardId(call.artboard) ? call.artboard : null;
  try {
    context = await open();
    const tools = new DesignToolset(context);
    if (!call.noStart) {
      design = await context.files.resolve(call.path);
      await tell('started', given, call.oids ?? []);
    }
    const outcome = await work(tools);
    design = outcome.design ?? design;
    await tell('done', outcome.artboard ?? given, outcome.oids ?? []);
    if (design && outcome.changed?.length) {
      await context.publish(design.node.id, { type: 'design.changed', designNodeId: design.node.id, nodeIds: [...new Set(outcome.changed)], at: new Date().toISOString() });
    }
    return { content: outcome.content };
  } catch (error) {
    const text = problemText(error);
    await tell('failed', given, call.oids ?? [], text).catch(() => undefined);
    return { isError: true, content: [{ type: 'text', text }] };
  }
}

const path = z
  .string()
  .min(1)
  .max(4096)
  .describe("The workspace path of the design: a folder holding design.json, such as /Marketing/Projects/Spring launch/Social posts (an older design's may end in .design)");
const artboard = z.string().min(1).max(200).describe("The artboard's id (8 characters), or its name when only one artboard has that name");
const oid = z
  .string()
  .regex(/^[a-z0-9]{6}([a-z0-9]{2})?$/, 'An oid is 6 letters or digits (8 for an artboard)')
  .describe("An element's data-oid (6 characters; the artboard's own id for the artboard)");
const oids = z.array(oid).min(1).max(200);
const html = z.string().min(1).max(1_000_000);
const styleValue = z.union([z.string().max(2000), z.number(), z.null()]);
const styles = z
  .record(z.string().min(1).max(64), styleValue)
  .describe('CSS properties, kebab-case or camelCase, to values. A number is px (opacity, z-index, font-weight and line-height take it bare); null removes the property.');
const coordinate = z.number().int().min(-1_000_000).max(1_000_000);
const size = z.number().int().min(1).max(20_000);
const templateIds = TEMPLATES.map((t) => t.id) as [string, ...string[]];

/** Text answers: a JSON part, and for HTML and outlines a plain one. */
const answer = (value: unknown, text?: string): CallToolResult['content'] => [json(value), ...(text !== undefined ? [{ type: 'text' as const, text }] : [])];

export function registerDesignTools(server: McpServer, open: () => Promise<DesignToolContext>, tools: Record<string, RegisteredTool>): void {
  const reads = { readOnlyHint: true, openWorldHint: false } as const;
  const writes = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

  tools.design_create = server.registerTool(
    'design_create',
    {
      title: 'Create a design',
      description:
        'Makes a design: a folder holding design.json (Otterflo\'s), artboards/ with one HTML file per artboard named after it, and index.html ' +
        'showing them all, in Files. Start from a template, styled with the ' +
        "workspace's brand kit: social-posts (Instagram, LinkedIn, Story), one-pager (letter, with a live data placeholder), slide-deck, ad-set, " +
        'email-header or blank. Missing folders are made; a name another folder or file has is refused. Then read design_get_info and change the copy and layout. ' +
        'With kind "cad" it makes a CAD model instead (model.js and params.json), and with kind "pcb" a circuit board (circuit.js and layout.json): ' +
        'edit those files with write_file and build them with the kind\'s CLI in your sandbox, as the answer says.',
      inputSchema: {
        path: path.describe('Where the new design goes: the new folder, such as /Marketing/Projects/Spring launch/Social posts'),
        template: z.enum(templateIds).optional().describe('The template to start from (HTML designs only). Without one the design has no artboards yet.'),
        kind: z
          .enum(['ui', 'cad', 'pcb'])
          .optional()
          .describe('What to make: ui, an HTML design of artboards (the default); cad, a parametric CAD model; pcb, a 2-layer circuit board.'),
      },
      annotations: writes,
    },
    (args) =>
      run(open, { tool: 'design_create', path: args.path, noStart: true }, async (t) => {
        const made = await t.create(args);
        return { design: made.design, changed: made.changed, oids: [], content: answer(made.result) };
      }),
  );

  tools.design_get_info = server.registerTool(
    'design_get_info',
    {
      title: 'Get a design',
      description:
        "Start here. A design's artboards (id, name, preset, position, size, element count, version), its brand kit (colors, fonts and radii, " +
        'each with the CSS variable to style with, logos, and whether brand.md holds its voice: read it with read_file before you write copy), ' +
        'its live data bindings (never their values), its assets, and the tasks it is linked to (`tasks`).',
      inputSchema: { path },
      annotations: reads,
    },
    (args) =>
      run(open, { tool: 'design_get_info', path: args.path }, async (t) => {
        const info = await t.getInfo(args);
        return { design: info.design, content: answer(info.result) };
      }),
  );

  tools.design_get_layers = server.registerTool(
    'design_get_layers',
    {
      title: 'Get layers',
      description:
        "An artboard's layer tree, one line per element: its oid, kind (frame, text, image, vector, shape), name, and the first words of its text. " +
        'Use the oids with the other design tools. Pass oid for one element and what is inside it.',
      inputSchema: {
        path,
        artboard,
        oid: oid.optional().describe('Only this element and what is inside it.'),
        depth: z.number().int().min(1).max(50).optional().describe('Levels below the start to show. Default 12.'),
      },
      annotations: reads,
    },
    (args) =>
      run(open, { tool: 'design_get_layers', path: args.path, artboard: args.artboard }, async (t) => {
        const layers = await t.getLayers(args);
        return { design: layers.design, artboard: layers.artboard.id, content: answer(layers.result.meta, layers.result.outline) };
      }),
  );

  tools.design_get_html = server.registerTool(
    'design_get_html',
    {
      title: 'Get HTML',
      description: 'The HTML of an artboard, or of one element, as stored (sanitized, with a data-oid on every element).',
      inputSchema: { path, artboard, oid: oid.optional().describe('Only this element.') },
      annotations: reads,
    },
    (args) =>
      run(open, { tool: 'design_get_html', path: args.path, artboard: args.artboard }, async (t) => {
        const got = await t.getHtml(args);
        return { design: got.design, artboard: got.artboard.id, content: answer(got.result.meta, got.result.html) };
      }),
  );

  tools.design_check = server.registerTool(
    'design_check',
    {
      title: 'Check a design',
      description:
        'Brand warnings (colors and fonts that are not the kit’s, each with the kit variable to use instead), artboards whose size no longer ' +
        'matches their preset, and what the sanitizer would remove from files written by hand. Warnings never block: fix what you can.',
      inputSchema: { path, artboard: artboard.optional().describe('Only this artboard. Default all.') },
      annotations: reads,
    },
    (args) =>
      run(open, { tool: 'design_check', path: args.path, artboard: args.artboard }, async (t) => {
        const checked = await t.check(args);
        return { design: checked.design, content: answer(checked.result) };
      }),
  );

  tools.design_create_artboard = server.registerTool(
    'design_create_artboard',
    {
      title: 'Create an artboard',
      description:
        'Adds an artboard: a frame of a fixed size (or height "auto" to hug its content), or a preset size (instagram-post, linkedin-post, story, ' +
        'letter, slide-title, slide-content, banner, square, skyscraper, email-header-light, email-header-dark, blank). Without x and y it goes ' +
        '120 px to the right of the rightmost artboard. html, if given, goes inside it; then build it up with design_write_html.',
      inputSchema: {
        path,
        name: z.string().trim().min(1).max(200).describe('Its name in the Artboards panel, such as "Instagram post, variant B".'),
        width: size.optional().describe('In px. Default the preset’s.'),
        height: z.union([size, z.literal('auto')]).optional().describe('In px, or "auto". Default the preset’s.'),
        x: coordinate.optional(),
        y: coordinate.optional(),
        preset: z.string().regex(/^[a-z0-9-]{1,40}$/).optional().describe('The preset size it is made from, such as instagram-post.'),
        html: html.optional().describe('Content for the artboard (its children), as in design_write_html.'),
      },
      annotations: writes,
    },
    (args) =>
      run(open, { tool: 'design_create_artboard', path: args.path }, async (t) => {
        const made = await t.createArtboard(args);
        return { design: made.design, artboard: made.artboard.id, oids: made.result.created, changed: made.changed, content: answer(made.result) };
      }),
  );

  tools.design_write_html = server.registerTool(
    'design_write_html',
    {
      title: 'Write HTML',
      description:
        'Adds HTML to an artboard, or replaces one element with it. Write one visual group per call (a header, a card, a row of buttons), not a ' +
        'whole page. Inline styles only: no <style>, classes, scripts or links. Lay out with flex or grid, and style with the brand variables from ' +
        'design_get_info (var(--brand-primary), var(--brand-font-display), var(--brand-radius-card)) instead of raw colors and fonts. Images must be ' +
        'assets: add one with design_add_asset and use its src (../assets/<name>). Name layers with data-name. Every element gets a data-oid. ' +
        'Answers the new oids, what the sanitizer removed, and brand warnings to fix. Look at the result with design_screenshot.',
      inputSchema: {
        path,
        artboard,
        html: html.describe('HTML for one visual group.'),
        parent: oid.optional().describe('The element to add into. Default the artboard itself.'),
        index: z.number().int().min(0).max(10_000).optional().describe('Its position among the parent’s elements. Default the end.'),
        replace: oid.optional().describe('Replace this element instead. One element in place of one keeps its oid.'),
      },
      annotations: writes,
    },
    (args) =>
      run(open, { tool: 'design_write_html', path: args.path, artboard: args.artboard, oids: [args.replace ?? args.parent].filter((o): o is string => !!o) }, async (t) => {
        const target = args.replace ?? args.parent;
        const edited = await t.edit(
          args,
          (current): DesignOp[] =>
            args.replace
              ? [{ op: 'replace', oid: args.replace, html: args.html }]
              : [{ op: 'insert', parent: args.parent ?? current.id, html: args.html, ...(args.index !== undefined ? { index: args.index } : {}) }],
          (write) => write.created,
        );
        if (target && edited.write.missing.includes(target)) throw new DesignError(404, `No element ${target} in this artboard. design_get_layers lists its oids.`);
        return {
          design: edited.design,
          artboard: edited.artboard.id,
          oids: edited.write.created,
          changed: edited.changed,
          content: answer({ created: edited.write.created, removed: edited.write.removed, brand: edited.brand, version: edited.artboard.version }),
        };
      }),
  );

  tools.design_update_styles = server.registerTool(
    'design_update_styles',
    {
      title: 'Update styles',
      description:
        'Sets CSS properties on elements, several at once: [{ oid, styles: { "font-size": 64, color: "var(--brand-primary)" } }]. null removes a ' +
        'property. Use the brand variables. Answers the elements updated, oids that weren’t there, what the sanitizer refused and brand warnings.',
      inputSchema: {
        path,
        artboard,
        updates: z.array(z.object({ oid, styles })).min(1).max(200),
      },
      annotations: writes,
    },
    (args) =>
      run(open, { tool: 'design_update_styles', path: args.path, artboard: args.artboard, oids: args.updates.map((u) => u.oid) }, async (t) => {
        const ops: DesignOp[] = args.updates.map((update) => ({
          op: 'styles',
          oid: update.oid,
          styles: Object.fromEntries(Object.entries(update.styles).map(([property, value]) => [property, cssValue(property, value)])),
        }));
        const edited = await t.edit(args, ops, () => args.updates.map((u) => u.oid));
        const missing = new Set(edited.write.missing);
        const updated = [...new Set(args.updates.map((u) => u.oid).filter((o) => !missing.has(o)))];
        return {
          design: edited.design,
          artboard: edited.artboard.id,
          oids: updated,
          changed: edited.changed,
          content: answer({ updated, missing: [...missing], removed: edited.write.removed, brand: edited.brand, version: edited.artboard.version }),
        };
      }),
  );

  tools.design_set_text = server.registerTool(
    'design_set_text',
    {
      title: 'Set text',
      description: 'Replaces the text of an element (a text layer’s inline formatting goes with it). Write copy in the brand’s voice, from brand.md.',
      inputSchema: { path, artboard, oid, text: z.string().max(20_000) },
      annotations: writes,
    },
    (args) =>
      run(open, { tool: 'design_set_text', path: args.path, artboard: args.artboard, oids: [args.oid] }, async (t) => {
        const edited = await t.edit(args, [{ op: 'text', oid: args.oid, text: args.text }], () => [args.oid]);
        if (edited.write.missing.includes(args.oid)) throw new DesignError(404, `No element ${args.oid} in this artboard. design_get_layers lists its oids.`);
        return { design: edited.design, artboard: edited.artboard.id, oids: [args.oid], changed: edited.changed, content: answer({ updated: args.oid, version: edited.artboard.version }) };
      }),
  );

  tools.design_rename_nodes = server.registerTool(
    'design_rename_nodes',
    {
      title: 'Rename layers',
      description: 'Names layers in the Layers panel: { [oid]: name }. The artboard’s own id renames the artboard, and its file in artboards/ with it.',
      inputSchema: { path, artboard, names: z.record(oid, z.string().trim().min(1).max(200)) },
      annotations: writes,
    },
    (args) =>
      run(open, { tool: 'design_rename_nodes', path: args.path, artboard: args.artboard, oids: Object.keys(args.names) }, async (t) => {
        const ops: DesignOp[] = Object.entries(args.names).map(([target, name]) => ({ op: 'attrs', oid: target, attrs: { name } }));
        const edited = await t.edit(args, ops, () => []);
        const missing = new Set(edited.write.missing);
        const updated = Object.keys(args.names).filter((o) => !missing.has(o));
        return { design: edited.design, artboard: edited.artboard.id, oids: updated, changed: edited.changed, content: answer({ updated, missing: [...missing] }) };
      }),
  );

  tools.design_move_nodes = server.registerTool(
    'design_move_nodes',
    {
      title: 'Move layers',
      description: 'Moves elements into another element, or to another place in the same one, in the order given. An element can’t go inside itself.',
      inputSchema: {
        path,
        artboard,
        oids,
        parent: oid.describe('The element to move them into: the artboard’s own id for its top level.'),
        index: z.number().int().min(0).max(10_000).optional().describe('Their position among the parent’s elements, once they are taken out. Default the end.'),
      },
      annotations: writes,
    },
    (args) =>
      run(open, { tool: 'design_move_nodes', path: args.path, artboard: args.artboard, oids: args.oids }, async (t) => {
        const edited = await t.edit(args, [{ op: 'move', oids: args.oids, parent: args.parent, ...(args.index !== undefined ? { index: args.index } : {}) }], () => args.oids);
        if (edited.write.missing.includes(args.parent)) throw new DesignError(404, `No element ${args.parent} in this artboard.`);
        const missing = new Set(edited.write.missing);
        const moved = args.oids.filter((o) => !missing.has(o));
        return { design: edited.design, artboard: edited.artboard.id, oids: moved, changed: edited.changed, content: answer({ moved, missing: [...missing] }) };
      }),
  );

  tools.design_duplicate_nodes = server.registerTool(
    'design_duplicate_nodes',
    {
      title: 'Duplicate layers',
      description:
        'Copies elements; each copy goes right after its original, with new oids. The artboard’s own id copies the whole artboard into a new one ' +
        'beside the others: the way to make a variant.',
      inputSchema: { path, artboard, oids },
      annotations: writes,
    },
    (args) =>
      run(open, { tool: 'design_duplicate_nodes', path: args.path, artboard: args.artboard, oids: args.oids }, async (t) => {
        const { design, listing } = await t.open(args.path);
        const current = await t.context.files.findArtboard(listing, args.artboard);
        const { root, elements } = splitRoot(args.oids, current.id);
        const created: string[] = [];
        const changed: string[] = [];
        let missing: string[] = [];
        if (elements.length) {
          const edited = await t.edit({ path: args.path, artboard: current.id }, [{ op: 'duplicate', oids: elements }], (w) => w.created);
          created.push(...edited.write.created);
          changed.push(...edited.changed);
          missing = edited.write.missing;
        }
        let artboardCopy: string | null = null;
        if (root) {
          const copy = await t.copyArtboard({ path: args.path, artboard: current.id });
          artboardCopy = copy.artboard.id;
          created.push(copy.artboard.id);
          changed.push(...copy.changed);
        }
        return {
          design,
          artboard: current.id,
          oids: created,
          changed,
          content: answer({ created, missing, ...(artboardCopy ? { artboard: artboardCopy } : {}) }),
        };
      }),
  );

  tools.design_delete_nodes = server.registerTool(
    'design_delete_nodes',
    {
      title: 'Delete layers',
      description:
        'Deletes elements and what is inside them; an earlier version of the artboard’s file brings them back. The artboard’s own id deletes the whole ' +
        'artboard instead: a person is asked first, every time, and no tool here brings it back.',
      inputSchema: { path, artboard, oids },
      annotations: writes,
    },
    (args) =>
      run(open, { tool: 'design_delete_nodes', path: args.path, artboard: args.artboard, oids: args.oids }, async (t) => {
        const { design, listing } = await t.open(args.path);
        const current = await t.context.files.findArtboard(listing, args.artboard);
        const { root, elements } = splitRoot(args.oids, current.id);
        if (root) {
          const removed = await t.deleteArtboard({ path: args.path, artboard: current.id });
          return { design, artboard: current.id, oids: [current.id], changed: removed.changed, content: answer({ deleted: [current.id], missing: [] }) };
        }
        const edited = await t.edit({ path: args.path, artboard: current.id }, [{ op: 'delete', oids: elements }], () => []);
        const missing = new Set(edited.write.missing);
        const deleted = elements.filter((o) => !missing.has(o));
        return { design, artboard: current.id, oids: deleted, changed: edited.changed, content: answer({ deleted, missing: [...missing] }) };
      }),
  );

  tools.design_add_asset = server.registerTool(
    'design_add_asset',
    {
      title: 'Add an asset',
      description:
        'Adds an image (PNG, JPEG, GIF, WebP or SVG, up to 20 MiB) to the design’s assets/ and answers its src (../assets/<name>), for an <img> ' +
        'or a background url(). Give one of: from (a workspace file to copy), svg (SVG markup) or base64 (the bytes). A name in use gets " 2". ' +
        'Outside images (http:, data:) are never shown: add them here first.',
      inputSchema: {
        path,
        name: z.string().trim().min(1).max(128).describe('Its file name, with the extension, such as logo.svg.'),
        from: z.string().min(1).max(4096).optional().describe('A workspace file to copy, such as /General/Company/brand/logo.png.'),
        svg: z.string().min(1).max(2_000_000).optional().describe('SVG markup.'),
        base64: z.string().min(1).max(28_000_000).optional().describe('The bytes, in base64.'),
      },
      annotations: writes,
    },
    (args) => addDesignAsset(open, args),
  );
}

/**
 * design_add_asset's work, for it and for a tool that adds an asset on the side (generate_image's
 * `designId`, contracts/model-routing.md, "Images"): the same checks, write and activity events.
 */
export function addDesignAsset(open: () => Promise<DesignToolContext>, args: { path: string; name: string; from?: string; svg?: string; base64?: string }): Promise<CallToolResult> {
  return run(open, { tool: 'design_add_asset', path: args.path }, async (t) => {
    const added = await t.addAsset(args);
    return { design: added.design, changed: added.changed, content: answer(added.result) };
  });
}
