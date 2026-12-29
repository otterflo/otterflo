import { Link } from "@tanstack/react-router";
import { Fragment, type ReactNode } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Face } from "@otterflo/ui/components/face";
import { ListRow } from "@otterflo/ui/components/list-row";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { HistoryIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import type { EntryBy } from "@/features/changes/change-entries";
import { ChangeTags } from "@/features/changes/change-tags";
import type { Thing } from "@/features/changes/what-happened";
import { kindLabel } from "@/features/home/words";
import { ItemIcon } from "@/features/icons";
import { AgentLogo } from "@/lib/agents";
import { at } from "@/lib/links";
import { pageTime, sinceTitle } from "@/lib/time";
import { getNode, type TreeState } from "@/lib/tree/tree-state";
import { FolderMark } from "../folder-mark";
import { rowAtWork, rowLeads, rowTags, rowWho, rowWords, thingLeads, thingOfRow, type ChangedRow, type ChatsAtWork } from "./changed";
import { HomeFileMark } from "./file-mark";
import type { PreviewSource } from "./home-previews";
import { MoreRows, RowSkeletons, TryAgain } from "./home-section";
import { useOwnTitle } from "./own-title";
import { placeMark } from "./place-mark";
import { placeOfRow, type Places } from "./place";
import type { LinkTo } from "./use-home-links";
import { useShowMore } from "./use-show-more";

/*
 * "Changed since Friday": what people and agents did to files and repositories since the person was here
 * last, newest first (./changed.ts has the rules). Each row leads to what changed; everything before that
 * is in History.
 */

/** Rows at first. */
const FIRST_ROWS = 6;
/** Of several files in one row, how many are named. */
const NAMED = 3;

/** What a row needs to know about the person who reads it. */
interface Reader {
  me: string;
  now: Date;
  source: PreviewSource;
  places: Places;
  /** People's pictures, by their user id. */
  pictures: ReadonlyMap<string, string>;
  /** The person's own chats an agent is in. */
  chats: ChatsAtWork;
  link: LinkTo;
  /** The one team folder the rows are of: they don't name it, and History opens with its changes. */
  teamId?: string;
}

export interface ChangedSectionProps extends Reader {
  /** Null while they aren't known. */
  rows: readonly ChangedRow[] | null;
  /** When the person was here last; null for a first visit. */
  since: string | null;
  /** There is more than these rows tell. */
  older: boolean;
  /** What changed couldn't be read. */
  failed: boolean;
  onRetry: () => void;
}

export function ChangedSection({ rows, since, older, failed, onRetry, ...reader }: ChangedSectionProps) {
  const { shown, list, more } = useShowMore(rows ?? [], FIRST_ROWS);
  const title = sinceTitle(since, reader.now);
  if (!failed && rows?.length === 0) {
    return (
      <section aria-label="Changes" className="flex flex-col pt-[27px]">
        <SectionTitle as="h2" className="px-1 [&_h2]:text-sm [&_h2]:font-normal [&_h2]:text-muted-foreground" action={<ToHistory teamId={reader.teamId} />}>
          {`Nothing c${title.slice(1)}.`}
        </SectionTitle>
      </section>
    );
  }
  return (
    <section aria-labelledby="home-changed" aria-busy={!rows && !failed} className="flex flex-col pt-[27px]">
      <SectionTitle id="home-changed" className="mb-[3px] px-1" action={<ToHistory teamId={reader.teamId} />}>
        {failed ? "Changed since your last visit" : rows ? title : <Skeleton className="h-2.5 w-40" />}
      </SectionTitle>
      {failed ? (
        <TryAgain onRetry={onRetry}>Can't load what changed.</TryAgain>
      ) : rows ? (
        <>
          <ul ref={list} aria-labelledby="home-changed">
            {shown.map((row) => (
              <li key={row.key}>
                <Row row={row} {...reader} />
              </li>
            ))}
          </ul>
          {more ? (
            <MoreRows onClick={more} />
          ) : older ? (
            <p className="px-1 pt-3 text-xs text-muted-foreground">
              Older changes are in{" "}
              <Link {...at.history()} search={{ team: reader.teamId } as never} className="text-link outline-none hover:underline focus-visible:underline">
                History
              </Link>
              .
            </p>
          ) : null}
        </>
      ) : (
        <RowSkeletons count={FIRST_ROWS} />
      )}
    </section>
  );
}

function ToHistory({ teamId }: { teamId?: string }) {
  return (
    <Link {...at.history()} search={{ team: teamId } as never} className="flex items-center gap-[5px] outline-none">
      <HugeiconsIcon icon={HistoryIcon} strokeWidth={1.75} aria-hidden className="size-[15px]" />
      History
    </Link>
  );
}

function Row({ row, me, now, source, places, pictures, chats, link, teamId }: { row: ChangedRow } & Reader) {
  const thing = thingOfRow(row);
  const { title: own, read } = useOwnTitle(thing, source);
  const { title, name } = rowWords(row, own);
  const atWork = rowAtWork(row, me, chats);
  const leads = rowLeads(row, source.state, atWork);
  const mark = row.kind === "files" ? row.things[0]! : thing;
  return (
    <ListRow
      title={title}
      picture={<Who by={row.by} picture={row.by.userId ? pictures.get(row.by.userId) : null} />}
      working={atWork === "working" && row.by.agent ? `${row.by.agent.name} is working on this` : false}
      icon={mark ? <Mark thing={mark} state={source.state} /> : row.kind === "repo" ? <ItemIcon nodeId={row.nodeId} size="xs" fallback={<ColorIcon name="repo" size={14} />} /> : undefined}
      note={[<About key="about" row={row} name={name} read={read} link={link} />, rowWho(row)]}
      tags={<ChangeTags tags={rowTags(row, atWork)} />}
      place={teamId ? undefined : placeMark(placeOfRow(row, places))}
      time={pageTime(row.at, now)}
      render={leads ? <a {...link(leads)} /> : undefined}
    />
  );
}

/** Who did it, as in History: a routine has its own icon. The second line has the name. */
export function Who({ by, picture }: { by: EntryBy; picture?: string | null }) {
  if (by.kind === "routine") return <ColorIcon name="routines" size={28} />;
  if (by.agent) return <AgentLogo agent={{ id: by.agent.id, logo: by.agent.id }} size={28} />;
  return <Face aria-hidden name={by.name.trim() || "Someone"} picture={picture} />;
}

/** A file by its kind, a folder as the tree draws it. */
function Mark({ thing, state }: { thing: Thing; state: TreeState }) {
  const folder = thing.kind === "folder" ? getNode(state, thing.nodeId) : undefined;
  if (folder) return <FolderMark folder={folder} state={state} size="xs" />;
  return <ItemIcon nodeId={thing.iconId ?? thing.nodeId} size="xs" fallback={<HomeFileMark file={thing} className="size-3.5" />} />;
}

/**
 * What a row is about, before who did it: the file's or the repository's name, the comment, or several
 * files' names. Where the title is the name already, what kind of thing it is.
 */
function About({ row, name, read, link }: { row: ChangedRow; name: string | null; /** Its title stays as it is. */ read: boolean; link: LinkTo }): ReactNode {
  if (row.kind === "comment") return `“${row.body}”`;
  if (row.kind === "repo") return name;
  const [thing] = row.things;
  if (row.things.length === 1) return name ?? (read ? kindLabel(thing!) : thing!.name);
  const things = row.things.slice(0, NAMED);
  const rest = row.things.length - things.length;
  return things.map((each, index) => {
    const leads = thingLeads(each);
    return (
      <Fragment key={each.nodeId}>
        {index === 0 ? null : index === things.length - 1 && rest === 0 ? " and " : ", "}
        {leads ? (
          <a {...link(leads)} className="outline-none hover:underline focus-visible:underline">
            {each.title}
          </a>
        ) : (
          each.title
        )}
        {index === things.length - 1 && rest > 0 ? ` and ${rest.toLocaleString("en-US")} more` : null}
      </Fragment>
    );
  });
}
