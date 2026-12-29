import { ItemIcon } from "@/features/icons";
import { kindLabel } from "@/features/home/words";
import { IconSlot } from "@otterflo/ui/components/icon-slot";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { CUT, cutText } from "@otterflo/ui/lib/cut-text";
import { HomeFileMark } from "./file-mark";
import { CARDS, type HomeCard } from "./group";
import { CardPreview, type PreviewSource } from "./home-previews";
import { TryAgain } from "./home-section";
import { placeMark } from "./place-mark";
import type { Places } from "./place";
import { reasonText } from "./reasons";
import type { LinkTo } from "./use-home-links";

/*
 * Jump back in: the files a person most likely wants next, the one touched last first, each a small
 * picture with its name under it. Why it is there and where it lives are in its tooltip.
 */

export interface JumpBackInProps {
  /** Null while they aren't known. */
  cards: readonly HomeCard[] | null;
  source: PreviewSource;
  places: Places;
  /** When the person was here last. */
  since: string | null;
  now: Date;
  link: LinkTo;
  /** The files couldn't be read. */
  failed: boolean;
  onRetry: () => void;
}

const GRID = "grid grid-cols-4 gap-4 @max-[700px]/page:grid-cols-2";

export function JumpBackIn({ cards, source, places, since, now, link, failed, onRetry }: JumpBackInProps) {
  if (cards?.length === 0 && !failed) return null;
  return (
    <section aria-labelledby="home-jump" aria-busy={!cards && !failed} className="flex flex-col gap-1.5 pt-6">
      <SectionTitle id="home-jump" className="px-1">
        Jump back in
      </SectionTitle>
      {failed ? (
        <TryAgain onRetry={onRetry}>Can't load your files.</TryAgain>
      ) : cards ? (
        <ul className={GRID}>
          {cards.map((card) => (
            <li key={card.file.nodeId} className="min-w-0">
              <FileCard card={card} source={source} place={placeMark(places.ofRoot(card.file.rootId)).name} reason={reasonText(card, { since, now })} link={link} />
            </li>
          ))}
        </ul>
      ) : (
        <div className={GRID}>
          {Array.from({ length: CARDS }, (_, index) => (
            <div key={index} className="flex flex-col gap-2">
              <Skeleton className="h-[108px] rounded-xl" />
              <Skeleton className="mx-1 my-[5px] h-2.5 w-24" />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function FileCard({ card, source, place, reason, link }: { card: HomeCard; source: PreviewSource; place: string; reason: string; link: LinkTo }) {
  const { file } = card;
  const about = [place, reason].filter(Boolean).join(" · ");
  return (
    <a
      {...link({ item: { kind: "node", node: { id: file.nodeId, name: file.name } } })}
      aria-description={`${kindLabel(file)} · ${about}`}
      onPointerEnter={({ currentTarget }) => {
        currentTarget.title = [cutText(currentTarget), about].filter(Boolean).join("\n");
      }}
      className="group flex min-w-0 flex-col gap-2 outline-none"
    >
      <CardPreview card={card} source={source} className="outline-offset-2 outline-border-focus group-hover:border-border-focus/60 group-focus-visible:border-border-focus group-focus-visible:outline-2" />
      <span className="flex min-w-0 items-center gap-1.5 px-1 text-left">
        {/* A touch larger than in a row. */}
        <IconSlot icon={<ItemIcon nodeId={file.iconId ?? file.nodeId} className="size-[15.5px]" fallback={<HomeFileMark file={file} className="size-[15.5px]" />} />} />
        <span {...CUT} className="min-w-0 flex-1 truncate text-sm text-foreground">
          {file.title}
        </span>
      </span>
    </a>
  );
}
