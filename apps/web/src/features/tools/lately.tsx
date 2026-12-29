import { useInfiniteQuery } from "@tanstack/react-query";
import { useId, useMemo, type ReactElement } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Face } from "@otterflo/ui/components/face";
import { ListRow } from "@otterflo/ui/components/list-row";
import { PageRow } from "@otterflo/ui/components/page-row";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Tag, type TagTone } from "@otterflo/ui/components/tag";
import { WorkingDots } from "@otterflo/ui/components/working-dots";
import { HistoryIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { ruleWords } from "@otterflo/ui/lib/rule-words";
import { useChatBeside } from "@/features/chats/beside/use-chat-beside";
import { firstName } from "@/features/chats/format";
import { openHere } from "@/features/chats/item-cards/item-card";
import { useNow } from "@/features/chats/use-now";
import { menuIcon } from "@/features/icons/drawings";
import { pluginActivityQuery } from "@/features/plugins/api";
import { barHeights, whoPart } from "@/features/plugins/lately";
import type { LatelyItem, LatelyWhere } from "@/features/plugins/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { clockTime, dayLine, pageTime } from "@/lib/time";
import { cn } from "@otterflo/ui/lib/utils";
import type { OpenItem } from "@/shell/open-item";
import { useOpenItem } from "@/shell/use-open-item";

/*
 * What agents did with one thing here, the newest first. Its page shows the newest three; "History" puts the
 * whole list, by day, in the chat's place.
 */

/**
 * What is worth saying about how it went. Nothing for what simply went well. A change that failed may have
 * been made with only its answer lost, so its words leave that open.
 */
export function latelyTag(item: Pick<LatelyItem, "outcome" | "live" | "effect" | "decidedBy" | "waitingFor">, viewerId: string): { tone: TagTone; text: string } | null {
  switch (item.outcome) {
    case "waiting":
      return !item.waitingFor || item.waitingFor.userId === viewerId ? { tone: "amber", text: "Waiting for you" } : { tone: "gray", text: `Waiting for ${firstName(item.waitingFor.name)}` };
    case "refused":
      return { tone: "gray", text: ruleWords("off").label };
    case "denied":
      return { tone: "gray", text: item.decidedBy ? `${item.decidedBy.userId === viewerId ? "You" : item.decidedBy.name} said no` : "Not allowed" };
    case "expired":
      return { tone: "gray", text: "Nobody answered" };
    case "failed":
      return { tone: "red", text: item.effect === "change" ? "Failed or no answer" : "Didn’t work" };
    case "canceled":
      return { tone: "gray", text: "Stopped" };
    default:
      return null;
  }
}

/** Where it happened, in a word or two: "HRTH-3", "Weekly numbers", "Renewals this month". */
export function latelyPlaceName(where: LatelyWhere | null): string | null {
  if (!where) return null;
  if (where.kind === "routine") return where.name;
  if (where.kind === "task") return where.title ?? where.taskId;
  return where.title ?? "A chat";
}

const PLACE_ICONS = { chat: "chats", task: "tasks", routine: "routines" } as const;

/** What a click on it opens. */
function placeItem(where: LatelyWhere): OpenItem {
  if (where.kind === "routine") return { kind: "routine", routine: { id: where.routineId, name: where.name } };
  if (where.kind === "task") return { kind: "task", id: where.taskId, title: where.title };
  return { kind: "chat", chat: { id: where.chatId, title: where.title } };
}

function Picture({ item, size }: { item: LatelyItem; size: 22 | 28 }) {
  if (item.live) return <WorkingDots size={20} label="An agent is working" />;
  if (item.where) return <ColorIcon name={menuIcon(PLACE_ICONS[item.where.kind])} size={size === 22 ? 22 : 24} />;
  if (item.agent) return <Face aria-hidden agent={{ harness: item.agent.id, name: item.agent.name }} size={size === 22 ? 20 : 28} />;
  return <ColorIcon name={menuIcon("chats")} size={22} />;
}

/** The link to where it happened. Undefined where the person can't go there. */
function usePlaceLink(where: LatelyWhere | null): ReactElement | undefined {
  const opener = useOpenItem();
  if (!where) return undefined;
  const item = placeItem(where);
  return <a href={opener.href(item)} onClick={(event) => openHere(event, () => opener.open(item))} />;
}

function LatelyRow({ item, viewerId, now }: { item: LatelyItem; viewerId: string; now: Date }) {
  const link = usePlaceLink(item.where);
  const place = latelyPlaceName(item.where);
  const tag = latelyTag(item, viewerId);
  return (
    <PageRow
      data-slot="lately-row"
      lead={
        <span className="-ml-px flex size-[22px] items-center justify-center">
          <Picture item={item} size={22} />
        </span>
      }
      leadSpeaks={item.live}
      title={item.summary}
      titleClassName="leading-[22px]"
      note={place ? <span className="hidden @max-[560px]/page:inline">{place}</span> : null}
      side={
        <>
          {tag ? <Tag tone={tag.tone}>{tag.text}</Tag> : null}
          {place ? <span className="max-w-44 truncate text-xs text-muted-foreground @max-[560px]/page:hidden">{place}</span> : null}
          <span className="min-w-[74px] text-right text-xs whitespace-nowrap text-muted-foreground @max-[560px]/page:min-w-0">{pageTime(item.at, now)}</span>
        </>
      }
      render={link}
      className="min-h-11"
    />
  );
}

/** The newest three things agents did with it, and the way to all of them. */
export function Lately({ pluginId, empty = "No agent has used it yet.", className }: { /** The id it has in what Plugins keeps: a database's own id. */ pluginId: string; empty?: string; className?: string }) {
  const { workspace, me } = useActiveWorkspace();
  const activity = useInfiniteQuery(pluginActivityQuery(workspace.id, pluginId));
  const items = activity.data?.pages[0]?.items ?? [];
  const now = new Date(useNow(60_000));
  const title = useId();
  const { lend } = useChatBeside();
  return (
    <section aria-labelledby={title} className={cn("flex min-w-0 flex-col", className)}>
      <SectionTitle
        id={title}
        action={
          items.length > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              className="-mr-1.5 gap-[5px] px-1.5 text-xs font-normal text-muted-foreground"
              onClick={() => lend({ title: "History", icon: HistoryIcon, content: <LatelyHistory pluginId={pluginId} /> })}
            >
              <HugeiconsIcon icon={HistoryIcon} strokeWidth={1.5} aria-hidden className="size-[15px]" />
              History
            </Button>
          ) : null
        }
      >
        Lately
      </SectionTitle>
      {activity.isPending ? (
        <div aria-busy="true" aria-label="Loading" className="flex flex-col">
          {[240, 180].map((width) => (
            <div key={width} className="flex h-11 items-center gap-3 px-1">
              <Skeleton className="size-5" />
              <Skeleton className="h-2.5" style={{ width }} />
            </div>
          ))}
        </div>
      ) : activity.isError ? (
        <p className="flex min-h-11 flex-wrap items-center gap-2.5 text-sm text-muted-foreground">
          Couldn't load what happened lately.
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
              <LatelyRow item={item} viewerId={me.user.id} now={now} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Seven days, the oldest first, as bars: how much it was used. */
function Week({ days }: { days: readonly number[] }) {
  const total = days.reduce((sum, count) => sum + count, 0);
  return (
    <p className="flex items-center gap-2.5 px-5 pt-1 pb-2 text-sm text-muted-foreground">
      <span aria-hidden className="flex h-4 items-end gap-[3px] forced-color-adjust-none">
        {barHeights(days).map((height, index) => (
          <span key={index} className={cn("w-[5px] rounded-[1.5px]", height === 0 ? "bg-meter-track" : "bg-chart-1")} style={{ height: height === 0 ? 2 : Math.round(height * 16) }} />
        ))}
      </span>
      {total === 1 ? "Once" : `${total.toLocaleString("en-US")} times`} in the last 7 days
    </p>
  );
}

function HistoryRow({ item, viewerId }: { item: LatelyItem; viewerId: string }) {
  const link = usePlaceLink(item.where);
  const tag = latelyTag(item, viewerId);
  return (
    <ListRow
      picture={<Picture item={item} size={28} />}
      working={item.live ? "An agent is working" : false}
      title={item.summary}
      note={[latelyPlaceName(item.where), whoPart(item, viewerId)]}
      tags={tag ? <Tag tone={tag.tone}>{tag.text}</Tag> : undefined}
      time={clockTime(item.at)}
      divided={false}
      render={link}
      className="min-h-12"
    />
  );
}

/** Everything agents did with it, by day, in the chat's place. */
export function LatelyHistory({ pluginId }: { pluginId: string }) {
  const { workspace, me } = useActiveWorkspace();
  const activity = useInfiniteQuery(pluginActivityQuery(workspace.id, pluginId));
  const minute = useNow(60_000);
  const items = useMemo(() => activity.data?.pages.flatMap((page) => page.items) ?? [], [activity.data]);
  const days = useMemo(() => byDay(items, new Date(minute)), [items, minute]);
  const week = activity.data?.pages[0]?.plugins[0]?.days;
  return (
    <div className="@container/page flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain pb-4">
      {week ? <Week days={week} /> : null}
      {days.map(({ day, items: ofDay }) => (
        <section key={day} aria-label={day} className="flex flex-col px-5">
          <h3 className="pt-3 pb-1 text-sm text-muted-foreground">{day}</h3>
          <ul className="flex flex-col">
            {ofDay.map((item) => (
              <li key={item.id}>
                <HistoryRow item={item} viewerId={me.user.id} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {activity.hasNextPage ? (
        <Button variant="ghost" className="mx-2.5 mt-2 self-start text-muted-foreground" loading={activity.isFetchingNextPage} onClick={() => void activity.fetchNextPage()}>
          Show older ones
        </Button>
      ) : null}
    </div>
  );
}

/** Each day of a list, in the order it came. */
export function byDay(items: readonly LatelyItem[], now: Date): { day: string; items: LatelyItem[] }[] {
  const days = new Map<string, LatelyItem[]>();
  for (const item of items) {
    const day = dayLine(item.at, now);
    days.set(day, [...(days.get(day) ?? []), item]);
  }
  return [...days].map(([day, ofDay]) => ({ day, items: ofDay }));
}
