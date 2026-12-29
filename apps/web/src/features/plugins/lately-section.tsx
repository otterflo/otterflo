import { useInfiniteQuery } from "@tanstack/react-query";
import { useId, type ReactElement } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Face } from "@otterflo/ui/components/face";
import { PageRow } from "@otterflo/ui/components/page-row";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Tag } from "@otterflo/ui/components/tag";
import { WorkingDots } from "@otterflo/ui/components/working-dots";
import { HistoryIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { openHere } from "@/features/chats/item-cards/item-card";
import { menuIcon } from "@/features/icons/drawings";
import { latelyPlaceName, latelyTag } from "@/features/tools/lately";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { pageTime } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { useView } from "@/lib/theme/view";
import type { OpenItem } from "@/shell/open-item";
import { useOpenItem } from "@/shell/use-open-item";
import { pluginActivityQuery } from "./api";
import { barHeights } from "./lately";
import { SectionWord } from "./rules-card";
import type { LatelyItem, LatelyWhere } from "./types";

/*
 * What agents did with one plugin: the newest three on its page, each with where it happened. The words are
 * the server's summary, "Posted to Slack", and never what was posted: nobody keeps that.
 */

const PLACE_ICONS = { chat: "chats", task: "tasks", routine: "routines" } as const;

/** What a click opens: where it happened. Null where the reader can't go. */
export function placeItem(where: LatelyWhere | null): OpenItem | null {
  if (!where) return null;
  if (where.kind === "routine") return { kind: "routine", routine: { id: where.routineId, name: where.name } };
  if (where.kind === "task") return { kind: "task", id: where.taskId, title: where.title };
  return { kind: "chat", chat: { id: where.chatId, title: where.title } };
}

/** Where it happened, as a picture: in a chat, a task or a routine, else the agent that did it on somebody's computer. */
function PlacePicture({ item }: { item: LatelyItem }) {
  if (item.live) return <WorkingDots size={20} label="An agent is working" />;
  if (!item.where && item.agent) return <Face aria-hidden agent={{ harness: item.agent.id, name: item.agent.name }} size={20} />;
  return <ColorIcon name={menuIcon(PLACE_ICONS[item.where?.kind ?? "chat"])} size={20} />;
}

function UseRow({ item, viewerId, now }: { item: LatelyItem; viewerId: string; now: Date }) {
  const opener = useOpenItem();
  const place = placeItem(item.where);
  const link: ReactElement | undefined = place ? <a href={opener.href(place)} onClick={(event) => openHere(event, () => opener.open(place))} /> : undefined;
  const name = latelyPlaceName(item.where);
  const tag = latelyTag(item, viewerId);
  return (
    <PageRow
      data-use={item.id}
      lead={
        <span className="flex size-5 items-center justify-center">
          <PlacePicture item={item} />
        </span>
      }
      leadSpeaks={item.live}
      title={item.summary}
      titleClassName="leading-[22px]"
      note={name ? <span className="hidden @max-[560px]/page:inline">{name}</span> : null}
      side={
        // In a narrow page the time stands beside the words and the tag beside where it happened, as in every list.
        <div className="flex items-center gap-3 @max-[560px]/page:flex-col-reverse @max-[560px]/page:items-end @max-[560px]/page:gap-0">
          {tag ? (
            <div className="flex items-center @max-[560px]/page:h-4">
              <Tag tone={tag.tone}>{tag.text}</Tag>
            </div>
          ) : null}
          {name ? <span className={cn("max-w-44 truncate text-xs text-muted-foreground @max-[560px]/page:hidden", tag && "@max-[700px]/page:max-w-28")}>{name}</span> : null}
          <span className="min-w-[70px] text-right text-xs whitespace-nowrap text-muted-foreground @max-[560px]/page:h-5 @max-[560px]/page:min-w-0 @max-[560px]/page:leading-5">{pageTime(item.at, now)}</span>
        </div>
      }
      render={link}
      className="min-h-11 px-0 @max-[560px]/page:min-h-[54px]"
    />
  );
}

/** Seven days, the oldest first, as bars. */
export function WeekBars({ days }: { days: readonly number[] }) {
  return (
    <span aria-hidden className="flex h-3.5 items-end gap-[3px] forced-color-adjust-none">
      {barHeights(days).map((height, index) => (
        <span key={index} className={cn("w-[5px] rounded-[1.5px]", height === 0 ? "bg-meter-track" : "bg-chart-1")} style={{ height: height === 0 ? 2 : Math.round(height * 14) }} />
      ))}
    </span>
  );
}

/** The newest three things agents did with a plugin, and "History" for all of them and for what `changed` about it. */
export function LatelySection({
  pluginId,
  empty = "No agent has used it yet.",
  onHistory,
  changed = false,
  className,
}: {
  pluginId: string;
  empty?: string;
  onHistory?: () => void;
  /** Its History has more than what agents did. */
  changed?: boolean;
  className?: string;
}) {
  const { workspace, me } = useActiveWorkspace();
  const detailed = useView() === "detailed";
  const activity = useInfiniteQuery(pluginActivityQuery(workspace.id, pluginId));
  const items = activity.data?.pages[0]?.items ?? [];
  const week = activity.data?.pages[0]?.plugins[0];
  const now = useNow(60_000);
  const title = useId();
  return (
    <section aria-labelledby={title} className={cn("flex min-w-0 flex-col", className)}>
      <SectionTitle
        id={title}
        note={
          detailed && week && week.total > 0 ? (
            <span className="flex items-center gap-2 text-xs">
              <WeekBars days={week.days} />
              {week.total.toLocaleString("en-US")} this week
            </span>
          ) : undefined
        }
        action={
          onHistory && (items.length > 0 || changed) ? (
            <SectionWord className="-mr-1.5 gap-[5px] px-1.5 text-xs font-normal text-muted-foreground" onClick={onHistory}>
              <HugeiconsIcon icon={HistoryIcon} strokeWidth={1.5} aria-hidden className="size-[15px]" />
              History
            </SectionWord>
          ) : null
        }
      >
        Lately
      </SectionTitle>
      {activity.isPending ? (
        <div aria-busy="true" aria-label="Loading" className="flex flex-col">
          {[240, 180].map((width) => (
            <div key={width} className="flex h-11 items-center gap-3">
              <Skeleton className="size-5" />
              <Skeleton className="h-2.5" style={{ width }} />
            </div>
          ))}
        </div>
      ) : activity.isError ? (
        <p className="flex min-h-11 flex-wrap items-center gap-2.5 text-sm text-muted-foreground">
          Couldn’t load what happened lately.
          <Button variant="outline" size="sm" onClick={() => void activity.refetch()}>
            Try again
          </Button>
        </p>
      ) : items.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="flex flex-col">
          {items.slice(0, 3).map((item) => (
            <li key={item.id} className="border-b border-line-subtle last:border-b-0">
              <UseRow item={item} viewerId={me.user.id} now={now} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
