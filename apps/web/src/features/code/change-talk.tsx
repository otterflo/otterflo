import { useEffect, useRef, useState } from "react";
import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { StateLine } from "@otterflo/ui/components/state-line";
import { Tag } from "@otterflo/ui/components/tag";
import { BubbleChatIcon } from "@otterflo/ui/lib/icons";
import { errorText, pullTimelineQuery } from "@/features/github/pull/api";
import { WriteError } from "@/features/github/pull/bits";
import { usePullScope, useRefresh } from "@/features/github/pull/context";
import { plural, pushedCommits, splitPath, taskStatusText, timelineText } from "@/features/github/pull/format";
import type { PullConversation, PullThreads, ReviewThread, TimelineItem } from "@/features/github/pull/types";
import { menuIcon } from "@/features/icons/drawings";
import { wordsAfter } from "@/lib/tab-words";
import { pageTime } from "@/lib/time";
import { lineWords } from "./change-parts";
import { CommentField } from "./comment-field";
import { LinkWords, type LinkTo } from "./link-words";
import { Comment, Thread } from "./threads";

/*
 * What people said about a change, in one line that opens it: the comments on its lines, everything that
 * happened in the order it did, and a field to write in. And where the change came from.
 */

/** The words of a comment or a review: all of them, or the line an older server sends. */
function wordsOf(item: TimelineItem): string | null {
  const { body, excerpt } = item.detail ?? {};
  if (typeof body === "string" && body.trim()) return body;
  return typeof excerpt === "string" && excerpt.trim() ? excerpt : null;
}

export const isComment = (item: TimelineItem): boolean => item.kind === "commented" || (item.kind === "reviewed" && wordsOf(item) !== null);

/** "3 comments"; "Comments" while there are more than this browser has read; null for none. */
export function commentsText(items: readonly TimelineItem[], threads: readonly ReviewThread[], more: boolean): string | null {
  const count = items.filter(isComment).length + threads.reduce((sum, thread) => sum + thread.comments.length, 0);
  if (more) return "Comments";
  return count === 0 ? null : plural(count, "comment");
}

/**
 * The line of comments. Without one it isn't there, until the menu asks for it (`open`): that is how
 * somebody writes the first. `lineLink` leads to a line in the review page.
 */
export function CommentsLine({
  threads,
  open,
  onOpen,
  write = false,
  lineLink,
}: {
  threads: PullThreads | undefined;
  open: boolean;
  onOpen: (open: boolean) => void;
  /** The cursor goes into the field. */
  write?: boolean;
  lineLink?: (path: string) => LinkTo;
}) {
  const { api, where } = usePullScope();
  const timeline = useInfiniteQuery(pullTimelineQuery(api, where));
  const items = timeline.data?.pages.flatMap((page) => page.items) ?? [];
  const all = threads?.threads ?? [];
  const text = commentsText(items, all, Boolean(timeline.hasNextPage)) ?? (open ? "Comments" : null);
  const line = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open && write) line.current?.scrollIntoView({ block: "nearest" });
  }, [open, write]);
  if (!text) return null;
  const unresolved = all.filter((thread) => !thread.isResolved);
  const resolved = all.length - unresolved.length;
  return (
    <div ref={line}>
      <StateLine mark="quiet" icon={BubbleChatIcon} text={text} open={open} onToggle={() => onOpen(!open)}>
        <div className="flex min-w-0 flex-col gap-5">
          {timeline.isError ? <p className="text-xs text-muted-foreground">{errorText(timeline.error, "What happened on GitHub didn't load.")}</p> : null}
          {unresolved.map((thread) => (
            <Thread key={thread.id} thread={thread} place={<LinePlace thread={thread} lineLink={lineLink} />} />
          ))}
          {resolved > 0 ? (
            <p className="text-xs text-muted-foreground">
              {plural(resolved, "resolved conversation")}{" "}
              <LinkWords to={lineLink?.(all.find((thread) => thread.isResolved)!.anchor.path)} className="text-link">
                in the code
              </LinkWords>
            </p>
          ) : null}
          <Happened items={items} />
          {timeline.hasNextPage ? (
            <Button variant="ghost" className="self-start" loading={timeline.isFetchingNextPage} onClick={() => void timeline.fetchNextPage()}>
              Show more
            </Button>
          ) : null}
          <WriteComment autoFocus={write} />
        </div>
      </StateLine>
    </div>
  );
}

function LinePlace({ thread, lineLink }: { thread: ReviewThread; lineLink?: (path: string) => LinkTo }) {
  return (
    <LinkWords to={lineLink?.(thread.anchor.path)} title={thread.anchor.path} className="hover:text-foreground focus-visible:text-foreground">
      on {splitPath(thread.anchor.path).name}, {lineWords(thread.anchor)}
    </LinkWords>
  );
}

/** Everything that happened, oldest first: comments whole, the rest in a line each. */
export function Happened({ items }: { items: readonly TimelineItem[] }) {
  const { now = new Date() } = usePullScope();
  if (items.length === 0) return null;
  return (
    <ol aria-label="What happened" className="flex min-w-0 flex-col gap-3">
      {items.map((item, index) => {
        const words = isComment(item) ? wordsOf(item) : null;
        const { who, what, detail } = timelineText(item);
        return (
          <li key={`${item.kind}:${item.at}:${index}`} className="min-w-0">
            {words ? (
              <Comment by={item.by} at={item.at} body={words} place={item.kind === "reviewed" && what !== "reviewed" ? what : null} />
            ) : (
              <p title={pushedCommits(item).map(({ subject }) => subject).join("\n") || undefined} className="flex min-w-0 gap-2.5 text-xs text-muted-foreground">
                <span aria-hidden className="flex w-[22px] shrink-0 items-center justify-center">
                  <span className="size-1 rounded-full bg-current" />
                </span>
                <span className="min-w-0 wrap-anywhere">
                  {who ? <span className="text-foreground">{who} </span> : null}
                  {what}
                  {detail ? `: ${detail}` : null}
                </span>
                <time dateTime={item.at} className="shrink-0">
                  {pageTime(item.at, now)}
                </time>
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** A comment on the whole change. */
export function WriteComment({ autoFocus = false }: { autoFocus?: boolean }) {
  const { api, where, page } = usePullScope();
  const refresh = useRefresh();
  const [body, setBody] = useState("");
  const ability = page.viewer.can.comment;
  const post = useMutation({
    mutationFn: ({ words, prefer }: { words: string; prefer?: "app" }) => api.comment(where.mountId, where.number, { body: words.trim(), ...(prefer ? { prefer } : {}) }),
    onSuccess: (_, { words }) => {
      setBody((now) => wordsAfter(now, words));
      refresh(["timeline"]);
    },
  });
  if (!ability?.allowed) return null;
  return (
    <CommentField low={!autoFocus} autoFocus={autoFocus} label="Write a comment" value={body} onChange={setBody} onSend={() => post.mutate({ words: body })} viewer={page.viewer} ability={ability} sending={post.isPending}>
      <WriteError error={post.error} action="Comment" onThroughApp={() => post.mutate({ words: body, prefer: "app" })} />
    </CommentField>
  );
}

/**
 * Where a change came from, for someone who may know: its task, or a chat that isn't beside the page.
 * `taskLink` and `onChat` are missing for someone who can't open it.
 */
export function CameFromLine({ from, taskLink, onChat }: { from: Pick<PullConversation, "taskId" | "taskTitle" | "taskStatus" | "chatId" | "chatTitle"> | null; taskLink?: LinkTo; onChat?: () => void }) {
  if (!from) return null;
  if (from.taskId) {
    const status = taskStatusText(from.taskStatus);
    return (
      <StateLine
        mark="quiet"
        icon={<ColorIcon name={menuIcon("tasks")} size={14} />}
        text={["From", from.taskId, from.taskTitle].filter(Boolean).join(" ")}
        tags={status ? <Tag tone="gray">{status}</Tag> : null}
        render={taskLink}
      />
    );
  }
  if (!from.chatId || !onChat) return null;
  return <StateLine mark="quiet" icon={<ColorIcon name={menuIcon("chats")} size={14} />} text={from.chatTitle ? `From the chat "${from.chatTitle}"` : "From a chat"} onClick={onChat} />;
}
