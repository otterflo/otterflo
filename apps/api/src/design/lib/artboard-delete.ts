// Deleting a whole artboard asks a person first, every time (contracts/design.md, "Agents: the
// design tools"): its file goes, and no design tool brings it back. Deleting layers doesn't ask:
// the artboard's versions bring them back. Framework-free.
import { designDisplayName, isArtboardId } from '@otterflo/design';
import { deleteArtboardCard } from '../../mcp/lib/approval-text.js';
import type { CallRule } from '../../mcp/lib/tool-gate.js';
import { DesignError } from './design-files.js';
import { problemText } from './design-tools.js';
import { type DesignToolContext, DesignToolset } from './design-toolset.js';

/**
 * Whether a call deletes a whole artboard: `design_delete_nodes` with an artboard's id among its
 * `oids`. Told by the input alone (an artboard's id has 8 characters, a layer's 6), so nothing
 * renamed or moved between the card and the call changes the answer.
 */
export function deletesArtboard(tool: string, input: { oids?: unknown }): boolean {
  return tool === 'design_delete_nodes' && Array.isArray(input.oids) && input.oids.some(isArtboardId);
}

/** "/Marketing/Campaign/Social posts" → "/Marketing/Campaign". */
const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';

/**
 * The gate's rule for a call that deletes a whole artboard, a run's or a local session's: it asks
 * whatever the tool's rule says (Off still holds), with a card that names the artboard and its
 * design. Null for every other call. One that can't go ahead (no such design or artboard, a folder
 * the run may not change), or that names another artboard too, is refused and asks nobody.
 */
export async function artboardDeleteRule(open: () => Promise<DesignToolContext>, agentName: string, tool: string, args: Record<string, unknown>): Promise<CallRule | null> {
  if (!deletesArtboard(tool, args)) return null;
  const { path, artboard: ref, oids } = args as { path: string; artboard: string; oids: string[] };
  try {
    const tools = new DesignToolset(await open());
    await tools.canWrite(path);
    const { design, listing } = await tools.open(path);
    const artboard = await tools.context.files.findArtboard(listing, ref);
    const other = oids.find((oid) => isArtboardId(oid) && oid !== artboard.id);
    if (other) {
      // Never let through, not even beside the artboard's own id: `artboard` can be a name, and once
      // that is the other artboard's name, a yes for the one on the card would delete the other.
      throw new DesignError(
        400,
        `${other} isn't a layer of the artboard ${artboard.id}, nor that artboard's own id. One call deletes one artboard: give its id as artboard and in oids.`,
      );
    }
    return {
      alwaysAsk: true,
      card: deleteArtboardCard(agentName, { artboard: artboard.tree.name ?? artboard.tree.root.label, design: designDisplayName(design.name), folder: folderOf(design.path) }),
    };
  } catch (error) {
    return { refusal: { isError: true, content: [{ type: 'text', text: problemText(error) }] } };
  }
}
