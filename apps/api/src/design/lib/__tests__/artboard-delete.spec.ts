import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { StorageError } from '../../../storage/lib/storage-http.js';
import { artboardDeleteRule, deletesArtboard } from '../artboard-delete.js';
import { DesignError, type DesignFiles, explainStorage } from '../design-files.js';
import type { DesignToolContext } from '../design-toolset.js';

const STORY = 'k3f9x2ab';
const POST = 'p0st1234';
const path = '/Marketing/Campaign/Social posts';
const design = { node: { id: 'n1', path }, path, name: 'Social posts' };
const board = (id: string, name: string | null) => ({ id, tree: { name, root: { label: 'Artboard' } } });

/** One HTML design with two artboards, found by id or by name as DesignFiles finds them. */
function opened(over: { files?: Partial<Record<keyof DesignFiles, unknown>>; writeScope?: string } = {}) {
  let opens = 0;
  const boards = [board(STORY, 'Story'), board(POST, 'Instagram post')];
  const context = {
    files: {
      resolve: async (given: string) => {
        if (given !== path) throw new DesignError(404, `No design at ${given}. Use list_files or search_files to find it, or design_create to make one.`);
        return design;
      },
      list: async () => ({ design }),
      readManifest: async () => ({ manifest: { bindings: {} }, node: null, version: null }),
      findArtboard: async (_listing: unknown, ref: string) => {
        const found = boards.find((one) => one.id === ref) ?? boards.find((one) => one.tree.name?.toLowerCase() === ref.toLowerCase());
        if (!found) throw new DesignError(404, `No artboard "${ref}" in Social posts. design_get_info lists its artboards.`);
        return found;
      },
      ...over.files,
    } as unknown as DesignFiles,
    writeScope: over.writeScope ?? null,
  } as unknown as DesignToolContext;
  const open = async () => {
    opens += 1;
    return context;
  };
  return { open, opens: () => opens };
}

const rule = (args: Record<string, unknown>, from = opened(), tool = 'design_delete_nodes') => artboardDeleteRule(from.open, 'Claude Code', tool, { path, artboard: STORY, ...args });
const said = async (answer: ReturnType<typeof rule>) => ((await answer)?.refusal?.content[0] as { text: string } | undefined)?.text;

describe('design_delete_nodes: which calls delete a whole artboard', () => {
  it("is told by the ids alone: an artboard's has 8 characters, a layer's 6", () => {
    expect(deletesArtboard('design_delete_nodes', { oids: [STORY] })).toBe(true);
    expect(deletesArtboard('design_delete_nodes', { oids: ['abc123', STORY] })).toBe(true);
    expect(deletesArtboard('design_delete_nodes', { oids: ['abc123', 'def456'] })).toBe(false);
    expect(deletesArtboard('design_delete_nodes', { oids: [] })).toBe(false);
    expect(deletesArtboard('design_delete_nodes', {})).toBe(false);
    expect(deletesArtboard('design_delete_nodes', { oids: STORY })).toBe(false);
    // Copying or renaming an artboard deletes nothing.
    expect(deletesArtboard('design_duplicate_nodes', { oids: [STORY] })).toBe(false);
  });
});

describe('design_delete_nodes: a whole artboard asks a person, every time', () => {
  it('asks with a card that names the artboard, its design and where it is', async () => {
    const card = {
      title: 'Delete the artboard “Story” from “Social posts”',
      details: 'Claude Code wants to delete the whole artboard “Story”, with everything on it, from the design “Social posts” in /Marketing/Campaign.',
    };
    expect(await rule({ oids: [STORY] })).toEqual({ alwaysAsk: true, card });
    // Named by its name, and with layers in the same call: they go with it.
    expect(await rule({ artboard: 'story', oids: [STORY] })).toEqual({ alwaysAsk: true, card });
    expect(await rule({ oids: ['abc123', STORY] })).toEqual({ alwaysAsk: true, card });
  });

  it("leaves layers and every other tool to their rule, without opening the design", async () => {
    const from = opened();
    expect(await rule({ oids: ['abc123', 'def456'] }, from)).toBeNull();
    expect(await rule({ oids: [STORY] }, from, 'design_duplicate_nodes')).toBeNull();
    expect(from.opens()).toBe(0);
  });

  it('refuses a call that names no artboard to delete, with the tool’s own words, and asks nobody', async () => {
    expect(await said(rule({ path: '/Marketing/Gone', oids: [STORY] }))).toMatch(/^No design at \/Marketing\/Gone\./);
    expect(await said(rule({ artboard: 'Poster', oids: [STORY] }))).toBe('No artboard "Poster" in Social posts. design_get_info lists its artboards.');
    // Another artboard's id, alone or beside its own: with a rename in between, a yes for the one on the card could come to delete that one.
    for (const [oids, other] of [[[POST], POST], [['abc123', POST], POST], [['zzzzzzzz'], 'zzzzzzzz'], [[STORY, POST], POST], [[POST, 'abc123', STORY], POST]] as Array<[string[], string]>) {
      expect(await rule({ oids }), oids.join()).toEqual({ refusal: { isError: true, content: [{ type: 'text', text: expect.any(String) }] } });
      expect(await said(rule({ oids }))).toBe(
        `${other} isn't a layer of the artboard ${STORY}, nor that artboard's own id. One call deletes one artboard: give its id as artboard and in oids.`,
      );
    }
  });

  it("refuses what the run may not change, and what can't be looked up, before anyone is asked", async () => {
    expect(await said(rule({ oids: [STORY] }, opened({ writeScope: '/General/Company' })))).toBe('This run can only change files in /General/Company.');
    const down = opened({ files: { resolve: async () => explainStorage(new StorageError(503, 'storage_unavailable', 'connect ECONNREFUSED'), path) } });
    expect(await said(rule({ oids: [STORY] }, down))).toBe('The storage service is unavailable. Try again in a moment.');
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const broken = opened({ files: { list: async () => Promise.reject(new Error('no such column "x"')) } });
    expect(await said(rule({ oids: [STORY] }, broken))).toBe('Something went wrong. Try again.');
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('no such column "x"'));
    logged.mockRestore();
  });
});
