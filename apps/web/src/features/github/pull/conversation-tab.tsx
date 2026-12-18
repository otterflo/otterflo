import { useState } from "react";
import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Textarea } from "@otterflo/ui/components/textarea";
import { CancelCircleIcon, CheckmarkCircle02Icon, HugeiconsIcon, MagicWand01Icon, PencilEdit02Icon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { Markdown } from "@/lib/markdown";
import { errorText, pullTimelineQuery } from "./api";
import { AgentFace, GithubMark, PersonFace, WriteError } from "./bits";
import { usePullScope, useRefresh, useSetPage } from "./context";
import { ago, bodyByLine, pushedCommits, shortSha, showsAsText, timelineText } from "./format";
import { MergeBox } from "./merge-box";
import type { PullRewrite, TimelineItem } from "./types";

/*
 * The Conversation tab (G4): the description card (how it was written, Edit, Rewrite with AI),
 * the timeline, the merge box, and a comment box at the bottom.
 */

export function ConversationTab() {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-[18px] overflow-y-auto px-6 pt-[18px] pb-10">
      <DescriptionCard />
      <Timeline />
      <MergeBox />
      <CommentBox />
    </div>
  );
}

export type DescriptionMode = { kind: "read" } | { kind: "edit"; text: string } | { kind: "rewriting" } | { kind: "preview"; rewrite: PullRewrite };

/**
 * The description: who wrote it ("Otterflo wrote this from the run and the diff"), Edit, and
 * Rewrite with AI, whose answer shows here first with Use it, Try again and Cancel. Nothing is
 * saved until Save or Use it.
 */
export function DescriptionCard({ initialMode }: { initialMode?: DescriptionMode }) {
  const { api, where, page, now } = usePullScope();
  const setPage = useSetPage();
  const refresh = useRefresh();
  const [mode, setMode] = useState<DescriptionMode>(initialMode ?? { kind: "read" });
  const [instruction, setInstruction] = useState("");
  const line = bodyByLine(page.bodyBy, now);
  const save = useMutation({
    mutationFn: ({ body, prefer }: { body: string; prefer?: "app" }) => api.update(where.mountId, where.number, { body, ...(prefer ? { prefer } : {}) }),
    onSuccess: (next) => {
      setPage(next);
      setMode({ kind: "read" });
      refresh(["timeline"]);
    },
  });
  const rewrite = useMutation({
    mutationFn: (text: string) => api.rewrite(where.mountId, where.number, text.trim() ? { instruction: text.trim().slice(0, 500) } : {}),
    onMutate: () => setMode({ kind: "rewriting" }),
    onSuccess: (answer) => setMode({ kind: "preview", rewrite: answer }),
    onError: () => setMode({ kind: "read" }),
  });
  const canEdit = Boolean(page.viewer.can.edit?.allowed);
  const canRewrite = Boolean(page.viewer.can.rewrite?.allowed);
  return (
    <section aria-label="Description" className="flex flex-col rounded-xl border border-border">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border pr-2 pl-3.5">
        {line ? (
          <>
            {line.mark === "otterflo" ? (
              <AgentFace agent={{ id: "otterflo" }} size={22} />
            ) : line.mark === "agent" ? (
              <AgentFace agent={page.bodyBy?.agent ?? null} size={22} />
            ) : line.mark === "github" ? (
              <GithubMark className="size-4" />
            ) : (
              <PersonFace person={{ login: page.bodyBy?.name ?? "", name: page.bodyBy?.name ?? null, avatarUrl: null, kind: "person", otterflo: null, agent: null }} size={22} />
            )}
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {line.strong ? <span className="font-semibold text-foreground">{line.strong} </span> : null}
              {line.rest}
            </span>
          </>
        ) : (
          <span className="flex-1" />
        )}
        {mode.kind === "read" && canEdit ? (
          <Button variant="ghost" onClick={() => setMode({ kind: "edit", text: page.body })}>
            <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.7} data-icon="inline-start" className="size-3.5" />
            Edit
          </Button>
        ) : null}
        {mode.kind === "read" && canRewrite ? (
          <Button variant="ghost" onClick={() => rewrite.mutate("")}>
            <HugeiconsIcon icon={MagicWand01Icon} strokeWidth={1.7} data-icon="inline-start" className="size-3.5" />
            Rewrite with AI
          </Button>
        ) : null}
      </div>
      {mode.kind === "edit" ? (
        <div className="flex flex-col gap-2.5 px-[18px] pt-3.5 pb-4">
          <Textarea autoFocus aria-label="Description" value={mode.text} maxLength={60_000} onChange={(event) => setMode({ kind: "edit", text: event.target.value })} className="min-h-40 rounded-md font-mono text-xs leading-5" />
          <WriteError error={save.error} action="Save" onThroughApp={() => save.mutate({ body: mode.text, prefer: "app" })} />
          <div className="flex justify-end gap-1.5">
            <Button variant="ghost" disabled={save.isPending} onClick={() => setMode({ kind: "read" })}>
              Cancel
            </Button>
            <Button className="px-3 font-semibold" loading={save.isPending} onClick={() => save.mutate({ body: mode.text })}>
              Save
            </Button>
          </div>
        </div>
      ) : mode.kind === "rewriting" ? (
        <div className="flex items-center gap-2 px-[18px] py-6 text-sm text-muted-foreground">
          <Spinner variant="current" className="size-4" />
          Rewriting the description…
        </div>
      ) : mode.kind === "preview" ? (
        <div className="flex flex-col">
          <div className="flex items-center gap-1.5 bg-tint px-[18px] py-2 text-xs text-tint-foreground">
            <HugeiconsIcon icon={MagicWand01Icon} strokeWidth={1.7} aria-hidden className="size-3.5" />
            Rewritten with AI. Nothing changes until you use it.
          </div>
          <div className="px-[18px] pt-3.5 pb-4">
            <Markdown text={mode.rewrite.body} reading className="wrap-anywhere" />
          </div>
          <WriteError error={save.error} action="Save" onThroughApp={() => save.mutate({ body: mode.rewrite.body, prefer: "app" })} className="px-[18px] pb-2" />
          <div className="flex items-center gap-1.5 border-t border-border px-3.5 py-2.5">
            <Input
              aria-label="What to change"
              placeholder="What to change? Shorter, mention the migration…"
              value={instruction}
              maxLength={500}
              onChange={(event) => setInstruction(event.target.value)}
              className="h-7 flex-1 text-xs"
            />
            <Button variant="ghost" disabled={save.isPending} onClick={() => rewrite.mutate(instruction)}>
              Try again
            </Button>
            <Button variant="ghost" disabled={save.isPending} onClick={() => setMode({ kind: "read" })}>
              Cancel
            </Button>
            <Button className="px-3 font-semibold" loading={save.isPending} onClick={() => save.mutate({ body: mode.rewrite.body })}>
              Use it
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2 px-[18px] pt-3.5 pb-4">
          {rewrite.error ? <p className="text-xs text-destructive">{errorText(rewrite.error)}</p> : null}
          {page.body.trim() ? <Markdown text={page.body} reading className="wrap-anywhere" /> : <p className="text-sm text-muted-foreground">No description.</p>}
        </div>
      )}
    </section>
  );
}

/** The timeline (`GET …/timeline`), oldest first, newer pages after "Show more". */
export function Timeline() {
  const { api, where } = usePullScope();
  const timeline = useInfiniteQuery(pullTimelineQuery(api, where));
  if (timeline.isPending) {
    return (
      <div className="flex flex-col gap-3 pl-3.5">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    );
  }
  if (timeline.isError) return <p className="pl-3.5 text-xs text-muted-foreground">{errorText(timeline.error, "The timeline didn't load.")}</p>;
  const items = timeline.data.pages.flatMap((one) => one.items);
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col">
      <TimelineList items={items} />
      {timeline.hasNextPage ? (
        <Button variant="ghost" size="sm" className="ml-[38px] self-start" loading={timeline.isFetchingNextPage} onClick={() => void timeline.fetchNextPage()}>
          Show more
        </Button>
      ) : null}
    </div>
  );
}

export function TimelineList({ items }: { items: readonly TimelineItem[] }) {
  const { now } = usePullScope();
  return (
    <ol aria-label="Timeline" className="relative flex flex-col pl-3.5">
      <span aria-hidden className="absolute inset-y-3.5 left-[25px] w-px bg-border" />
      {items.map((item, index) => {
        const words = timelineText(item);
        const commits = item.kind === "pushed" ? pushedCommits(item) : [];
        const approved = item.kind === "reviewed" && String(item.detail?.state ?? "").toLowerCase() === "approved";
        return (
          <li key={`${item.kind}:${item.at}:${index}`} className="relative flex h-[34px] shrink-0 items-center gap-2.5">
            <TimelineFace item={item} />
            <span className="shrink-0 truncate text-xs text-muted-foreground">
              {words.who ? <span className="font-medium text-foreground">{words.who} </span> : null}
              <span className={cn(!words.who && "font-medium text-foreground")}>{words.what}</span>
            </span>
            {commits.map((commit) => (
              <span key={commit.sha} title={commit.subject} className="flex h-5 shrink-0 items-center rounded-[5px] bg-muted px-1.5 font-mono text-[12px] leading-4 text-foreground">
                {shortSha(commit.sha)}
              </span>
            ))}
            {approved ? <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={1.8} aria-hidden className="size-3.5 shrink-0 text-success" /> : null}
            {words.detail ? (
              <span className={cn("min-w-0 flex-1 truncate text-xs", item.kind === "checks" ? "text-muted-foreground" : "text-foreground")}>{words.detail}</span>
            ) : (
              <span className="flex-1" />
            )}
            <span className="shrink-0 text-[12px] leading-4 text-muted-foreground">{ago(item.at, now)}</span>
          </li>
        );
      })}
    </ol>
  );
}

function TimelineFace({ item }: { item: TimelineItem }) {
  if (item.kind === "checks") {
    const failed = item.detail?.state === "failed";
    return (
      <span className={cn("relative flex size-[22px] shrink-0 items-center justify-center rounded-full border-2 border-background", failed ? "bg-callout-caution text-destructive" : "bg-callout-tip text-success")}>
        <HugeiconsIcon icon={failed ? CancelCircleIcon : Tick02Icon} strokeWidth={2.2} aria-hidden className="size-3.5" />
      </span>
    );
  }
  return (
    <span className="relative flex shrink-0 rounded-full border-2 border-background bg-background">
      <PersonFace person={item.by} size={20} />
    </span>
  );
}

/** A comment in the conversation (`POST …/comments` without a line), and who it shows as. */
export function CommentBox() {
  const { api, where, page } = usePullScope();
  const refresh = useRefresh();
  const [body, setBody] = useState("");
  const ability = page.viewer.can.comment;
  const post = useMutation({
    mutationFn: ({ prefer }: { prefer?: "app" }) => api.comment(where.mountId, where.number, { body: body.trim(), ...(prefer ? { prefer } : {}) }),
    onSuccess: () => {
      setBody("");
      refresh(["timeline"]);
    },
  });
  if (!ability?.allowed) return null;
  const shows = showsAsText(page.viewer, ability);
  return (
    <section aria-label="Add a comment" className="flex flex-col gap-2.5 rounded-xl border border-border p-2.5">
      <Textarea aria-label="Add a comment" placeholder="Add a comment" value={body} maxLength={60_000} onChange={(event) => setBody(event.target.value)} className="min-h-[72px] rounded-md text-sm" />
      <WriteError error={post.error} action="Comment" onThroughApp={() => post.mutate({ prefer: "app" })} />
      <div className="flex items-center gap-1.5">
        {ability.actsAs === "person" ? <GithubMark className="size-3 opacity-70" /> : null}
        <span className="min-w-0 flex-1 truncate text-[12px] leading-4 text-muted-foreground">{shows}</span>
        <Button className="px-3 font-semibold" disabled={!body.trim()} loading={post.isPending} onClick={() => post.mutate({})}>
          Comment
        </Button>
      </div>
    </section>
  );
}
