import type { ReactNode } from "react";
import { AskAboutChange } from "@/features/changes/thing-change";
import { HistoryLine, type LinePlace } from "@/features/changes/thing-history";
import { useHistoryState, useThingHistory } from "@/features/changes/use-thing-history";
import { useSeen } from "@/features/chats/use-change-count";
import { useNow } from "@/features/chats/use-now";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { momentTitle } from "@/lib/time";
import { getNode } from "@/lib/tree/tree-state";
import { aboutChange, aboutDesign, type AskedDesign } from "../about-design";
import { ChangeView } from "./change-view";
import type { KnownArtboards } from "./design-changes";
import type { ArtboardDress } from "./drawn-artboard";
import { useChangeTitle } from "./use-change-words";
import { useDesignHistory, type DesignChange } from "./use-design-history";

/*
 * The History of a design or a brand kit: the list has the chat's place, and the change that is picked
 * has the page's (features/changes/use-thing-history.tsx).
 */

interface HistoryOptions {
  design: AskedDesign;
  canEdit: boolean;
  /** Its artboards, for a design that has some. */
  known?: KnownArtboards;
  dress?: ArtboardDress;
}

const NO_ARTBOARDS: KnownArtboards = new Map();
const UNDRESSED: ArtboardDress = { css: "", assetUrl: () => undefined };

export interface HistoryPane {
  open: boolean;
  toggle: () => void;
  close: () => void;
  /** What the page shows in the canvas's place, while it is open and something changed. */
  page: ReactNode;
}

export function useHistoryPane({ design, canEdit, known = NO_ARTBOARDS, dress = UNDRESSED }: HistoryOptions): HistoryPane {
  const at = useHistoryState(design.id);
  const tree = useTreeState();
  const history = useDesignHistory(design.id, known, at.open);
  const { change, onBack } = useThingHistory(at, {
    history,
    line: ChangeLine,
    box: (picked) => <AskAboutPicked design={design} change={picked} canEdit={canEdit} onFailed={() => at.show(picked.key)} />,
  });
  return {
    open: at.open,
    toggle: () => (at.open ? at.close() : at.show()),
    close: at.close,
    page: change ? <ChangeView change={change} dress={dress} nowOf={(nodeId) => getNode(tree, nodeId)?.version ?? null} canEdit={canEdit} onBack={onBack} /> : null,
  };
}

/** Its files are read for a better title once the line is on screen. */
function ChangeLine({ change, ...place }: { change: DesignChange } & LinePlace) {
  const [ref, seen] = useSeen();
  return <HistoryLine ref={ref} change={change} title={useChangeTitle(change, seen)} {...place} />;
}

function AskAboutPicked({ design, change, canEdit, onFailed }: { design: AskedDesign; change: DesignChange; canEdit: boolean; onFailed: () => void }) {
  const now = new Date(useNow(60_000));
  const about = aboutChange(design, { title: useChangeTitle(change, true), when: momentTitle(change.at, now), files: change.files });
  return <AskAboutChange about={about} thing={aboutDesign(design, 0, canEdit)} onFailed={onFailed} />;
}
