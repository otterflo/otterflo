import { Link } from "@tanstack/react-router";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { StartCard } from "@otterflo/ui/components/start-card";
import type { ColorIconName } from "@otterflo/ui/lib/color-icons";
import { draftsOf, isBlank, useDraftPart, type DraftPicks, type DraftStore } from "@/features/chats/drafts";
import { focusOptions } from "@/features/chats/focus-api";
import { useCanMake } from "@/features/empty/can-make";
import { HOME_DRAFT } from "@/features/home/home-box";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import type { TreeState } from "@/lib/tree/tree-state";
import { AskPicture, type AskBrand } from "./ask-pictures";
import { apiUrl } from "./company";
import { brandStillThere, firstAsks, joinedAsks, stillAsks, type AskKind, type FirstAsk } from "./first-asks";
import type { FirstDay } from "./first-day-rules";
import type { OnboardingState } from "./types";

/**
 * The first things to ask for, under Home's message box. The first one's words are in the box when the
 * page opens, and its folder is the chat's: Send is all there is to do. Another card's take their place.
 * What an agent would have to make is there only for somebody who can change its folder.
 */
export function FirstThings({ day, setup, files, teams }: { day: FirstDay; setup: OnboardingState | null; files: TreeState; teams: readonly Team[] }) {
  const { workspace } = useActiveWorkspace();
  const company = useMemo(() => (setup ? brandStillThere(setup.company, files) : null), [setup, files]);
  const canMake = useCanMake();
  const asks = useMemo(
    () => (day === "joined" ? joinedAsks(workspace.name) : firstAsks(workspace.name, company, teams)).filter(({ kind, team }) => (kind === "folders" ? teams.length > 0 : canMake(team?.rootId))),
    [day, workspace.name, company, teams, canMake],
  );
  const box = useCardInBox(draftsOf(workspace.id), asks);
  if (asks.length === 0) return null;
  return (
    <FirstThingsView
      {...box}
      asks={asks}
      brand={{ name: workspace.name, logoUrl: company?.logo ? apiUrl(company.logo.url) : null, colors: company?.colors ?? [] }}
      teams={teams}
      needsModel={setup?.model.usable === false}
    />
  );
}

export interface FirstThingsViewProps {
  asks: readonly FirstAsk[];
  /** The id of the one whose words are in the box. */
  chosen: string | null;
  onChoose: (ask: FirstAsk) => void;
  /** Brings back what the person had written before a card took its place; null when nothing was lost. */
  onUndo: (() => void) | null;
  brand: AskBrand;
  teams: readonly Team[];
  /** The agent can't answer yet, and this person can change that. */
  needsModel?: boolean;
}

const ICONS: Record<AskKind, ColorIconName> = { page: "doc", design: "designs", sheet: "sheets", tasks: "tasks", folders: "folder" };

export function FirstThingsView({ asks, chosen, onChoose, onUndo, brand, teams, needsModel = false }: FirstThingsViewProps) {
  return (
    <section aria-labelledby="home-first-things">
      {needsModel ? (
        <p className="px-1 pt-2.5 text-xs text-muted-foreground">
          Otterflo needs a model before it can answer.{" "}
          <Link {...at.settings("models")} className="text-link outline-none hover:underline focus-visible:underline">
            Add one
          </Link>
        </p>
      ) : null}
      <SectionTitle
        id="home-first-things"
        className="mt-6 mb-1.5 px-1"
        action={
          <>
            <span role="status">{onUndo ? "Your words were replaced." : null}</span>
            {onUndo ? (
              <button type="button" onClick={onUndo}>
                Undo
              </button>
            ) : null}
          </>
        }
      >
        Start with one of these
      </SectionTitle>
      <div className="grid grid-cols-3 gap-[18px] @max-[600px]/page:grid-cols-1">
        {asks.map((ask) => (
          <StartCard
            key={ask.id}
            picture={<AskPicture kind={ask.kind} brand={brand} teams={teams} />}
            icon={<ColorIcon name={ICONS[ask.kind]} />}
            title={ask.title}
            why={ask.why}
            chosen={ask.id === chosen}
            onChoose={() => onChoose(ask)}
          />
        ))}
      </div>
    </section>
  );
}

const folderOf = ({ team }: FirstAsk) => (team ? (focusOptions([team], null).teams[0] ?? null) : null);

/** Puts a card's words in Home's box, with its folder: they live where the box keeps its own (features/chats/drafts.ts). */
function useCardInBox(drafts: DraftStore, asks: readonly FirstAsk[]): Pick<FirstThingsViewProps, "chosen" | "onChoose" | "onUndo"> {
  const words = useDraftPart(drafts, HOME_DRAFT, ({ text }) => text);
  const untouched = useDraftPart(drafts, HOME_DRAFT, ({ suggested }) => suggested);
  /** What the person had written, and picked, before a card's words came in its place. */
  const [before, setBefore] = useState<{ text: string; folder: DraftPicks["folder"] } | null>(null);
  const first = useRef(asks[0]);
  first.current = asks[0];

  // Before the page is drawn, so that nobody sees an empty box first. What they wrote here and never sent stays.
  useLayoutEffect(() => {
    const draft = drafts.get(HOME_DRAFT);
    if (first.current && isBlank(draft) && !draft.sending) {
      drafts.suggest(HOME_DRAFT, first.current.prompt);
      if (draft.picks.folder === undefined) drafts.pick(HOME_DRAFT, { folder: folderOf(first.current) });
    }
    // Words that nobody wrote go with the cards.
    return () => drafts.leave(HOME_DRAFT);
  }, [drafts]);

  return {
    chosen: asks.find((ask) => stillAsks(ask, words))?.id ?? null,
    onChoose(ask) {
      const { text, suggested, sending, picks } = drafts.get(HOME_DRAFT);
      if (sending) return;
      if (!suggested) setBefore(text.trim() ? { text, folder: picks.folder } : null);
      drafts.suggest(HOME_DRAFT, ask.prompt);
      drafts.pick(HOME_DRAFT, { folder: folderOf(ask) });
      drafts.focus(HOME_DRAFT);
    },
    // Once they write again, their newer words are not to be lost for the older ones.
    onUndo:
      before && untouched
        ? () => {
            drafts.write(HOME_DRAFT, before.text);
            drafts.pick(HOME_DRAFT, { folder: before.folder });
            drafts.focus(HOME_DRAFT);
            setBefore(null);
          }
        : null,
  };
}
