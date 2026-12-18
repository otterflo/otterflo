import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Textarea } from "@otterflo/ui/components/textarea";
import { ArrowDown01Icon, CheckmarkCircle02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { Markdown } from "@/lib/markdown";
import { errorText, pullFilesQuery, pullKeys } from "./api";
import { GithubMark, PersonFace, WriteError } from "./bits";
import { useDrafts, usePullScope, useRefresh, type DraftState } from "./context";
import { DiffFileTree, DiffView, useDiffLayout, type DiffAnnotation } from "./diff-seam";
import { ago, blobShaFor, draftLineText, personLabel, plural, showsAsText } from "./format";
import type { DiffAnchor, PullFiles, PullThreads, ReviewThread } from "./types";

/*
 * The Files tab (G3): "1 of 3 viewed" and the file list with Viewed checkboxes on the left, the
 * diff on the right with the review threads and the viewer's draft comments under their lines.
 * A "+" on a hovered line starts a draft ("Add a comment on line 42"), saved a second after
 * typing stops, until Comment posts it or Cancel drops it.
 */

export function FilesTab({ path, threads }: { path: string | null; threads: PullThreads | undefined }) {
  const { api, where, page } = usePullScope();
  const queryClient = useQueryClient();
  const drafts = useDrafts();
  const [layout] = useDiffLayout();
  const files = useQuery(pullFilesQuery(api, where, page.headSha));
  const [active, setActive] = useState<string | null>(path);
  useEffect(() => setActive(path), [path]);

  const filesKey = pullKeys.files(where.workspaceId, where.mountId, where.number, page.headSha);
  const viewed = useMutation({
    mutationFn: (input: { path: string; viewed: boolean; blobSha: string | null }) => api.viewed(where.mountId, where.number, input),
    onMutate: ({ path: file, viewed: on }) => {
      const before = queryClient.getQueryData<PullFiles>(filesKey)?.viewed[file];
      queryClient.setQueryData<PullFiles>(filesKey, (data) => (data ? { ...data, viewed: { ...data.viewed, [file]: { viewed: on, stale: false } } } : data));
      return { before };
    },
    onSuccess: ({ path: file, viewed: mark }) => queryClient.setQueryData<PullFiles>(filesKey, (data) => (data ? { ...data, viewed: { ...data.viewed, [file]: mark } } : data)),
    onError: (_error, { path: file }, context) =>
      queryClient.setQueryData<PullFiles>(filesKey, (data) => {
        if (!data) return data;
        const next = { ...data.viewed };
        if (context?.before) next[file] = context.before;
        else delete next[file];
        return { ...data, viewed: next };
      }),
  });

  const annotations = useMemo<DiffAnnotation[]>(() => {
    const marks: DiffAnnotation[] = (threads?.threads ?? []).map((thread) => ({
      id: `thread:${thread.id}`,
      anchor: thread.anchor,
      outdated: thread.isOutdated,
      render: () => <ThreadBlock thread={thread} />,
    }));
    for (const draft of drafts.list) marks.push({ id: `draft:${draft.id}`, anchor: draft.anchor, render: () => <DraftBlock draft={draft} /> });
    return marks;
  }, [threads, drafts.list]);

  const toggleViewed = (file: string, on: boolean) => {
    const found = files.data?.files.find((one) => one.path === file);
    viewed.mutate({ path: file, viewed: on, blobSha: found ? blobShaFor(found) : null });
  };
  const canComment = Boolean(page.viewer.can.line_comment?.allowed) && page.state === "open";

  if (files.isPending) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1">
        <div className="flex w-[248px] shrink-0 flex-col gap-3 border-r border-border px-4 pt-4">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
        <div className="flex-1 p-6">
          <Skeleton className="h-40 w-full" />
        </div>
      </div>
    );
  }
  if (files.isError) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center">
        <p className="text-sm text-muted-foreground">{errorText(files.error, "The files didn't load.")}</p>
        <Button variant="outline" onClick={() => void files.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  const data = files.data;
  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <div className="flex w-[248px] shrink-0 flex-col overflow-y-auto border-r border-border px-2.5 pt-3.5">
        <DiffFileTree
          variant="list"
          files={data.files}
          activePath={active ?? data.files[0]?.path ?? null}
          onSelect={setActive}
          viewed={data.viewed}
          onToggleViewed={toggleViewed}
        />
        {data.moreFiles ? (
          <p className="px-1.5 py-3 text-[12px] leading-4 text-muted-foreground">
            {plural(data.moreFiles.count, "more file")} on GitHub, not shown here.
          </p>
        ) : null}
      </div>
      <div className="min-w-0 flex-1 overflow-y-auto">
        <DiffView
          files={data.files}
          layout={layout}
          activePath={active}
          onActivePathChange={setActive}
          viewed={data.viewed}
          onToggleViewed={toggleViewed}
          annotations={annotations}
          onAddComment={canComment ? (anchor) => drafts.start(anchor) : undefined}
          emptyText="No files changed."
        />
      </div>
    </div>
  );
}

/** The gray band a thread or a draft sits in, under its line. */
function Band({ children }: { children: ReactNode }) {
  return <div className="flex border-y border-border bg-sidebar px-5 pt-2 pb-2.5">{children}</div>;
}

function ThreadBlock({ thread }: { thread: ReviewThread }) {
  return (
    <Band>
      <ReviewThreadView thread={thread} />
    </Band>
  );
}

function DraftBlock({ draft }: { draft: DraftState }) {
  return (
    <Band>
      <DraftBox draft={draft} />
    </Band>
  );
}

/**
 * A review thread: its comments (an agent's as "Otterflo for Alex", a person's through the app as
 * "Alex Morgan via Otterflo"), a reply box and Resolve. A resolved thread folds to one line.
 */
export function ReviewThreadView({ thread, defaultOpen }: { thread: ReviewThread; defaultOpen?: boolean }) {
  const { api, where, page, now } = usePullScope();
  const queryClient = useQueryClient();
  const refresh = useRefresh();
  const [open, setOpen] = useState(defaultOpen ?? !thread.isResolved);
  const [reply, setReply] = useState("");
  const threadsKey = pullKeys.threads(where.workspaceId, where.mountId, where.number);
  const putThread = (next: ReviewThread) =>
    queryClient.setQueryData<PullThreads>(threadsKey, (before) => (before ? { ...before, threads: before.threads.map((one) => (one.id === next.id ? next : one)) } : before));
  const send = useMutation({
    mutationFn: ({ prefer }: { prefer?: "app" }) => api.reply(where.mountId, where.number, thread.id, { body: reply.trim(), ...(prefer ? { prefer } : {}) }),
    onSuccess: ({ comment }) => {
      putThread({ ...thread, comments: [...thread.comments, comment] });
      setReply("");
      refresh(["threads", "timeline"]);
    },
  });
  const resolve = useMutation({
    mutationFn: ({ resolved, prefer }: { resolved: boolean; prefer?: "app" }) => api.resolve(where.mountId, where.number, thread.id, { resolved, ...(prefer ? { prefer } : {}) }),
    onSuccess: ({ thread: next }) => {
      putThread(next);
      setOpen(!next.isResolved);
      refresh(["threads"]);
    },
  });
  const first = thread.comments[0];
  if (thread.isResolved && !open) {
    const by = thread.resolvedBy ? personLabel(thread.resolvedBy) : null;
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-expanded={false}
        className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-border bg-background px-3 text-left text-xs outline-none hover:bg-accent focus-visible:bg-accent"
      >
        <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={1.7} aria-hidden className="size-3.5 shrink-0 text-success" />
        <span className="shrink-0 font-medium text-foreground">Resolved</span>
        {by ? <span className="shrink-0 text-muted-foreground">by {by.suffix ? `${by.name} ${by.suffix}` : by.name}</span> : null}
        {first ? <span className="min-w-0 flex-1 truncate text-muted-foreground">· {first.body.replace(/\s+/g, " ")}</span> : <span className="flex-1" />}
        <span className="shrink-0 text-[12px] leading-4 text-muted-foreground">{plural(thread.comments.length, "comment")}</span>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 -rotate-90 text-muted-foreground" />
      </button>
    );
  }
  const replyAbility = page.viewer.can.reply;
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && !event.shiftKey && reply.trim() && !send.isPending) {
      event.preventDefault();
      send.mutate({});
    }
  };
  return (
    <div className="flex min-w-0 flex-1 flex-col rounded-lg border border-border bg-background" data-thread={thread.id}>
      {thread.isOutdated ? <p className="border-b border-border px-3 py-1.5 text-[12px] leading-4 text-muted-foreground">On line {thread.anchor.line}, which changed since</p> : null}
      {thread.comments.map((comment, index) => {
        const who = personLabel(comment.author);
        return (
          <div key={comment.id} className={cn("flex gap-2.5 px-3", index === 0 ? "pt-3 pb-2.5" : "border-t border-border pt-2.5 pb-3")}>
            <PersonFace person={comment.author} size={22} />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex h-[22px] shrink-0 items-center gap-1.5">
                <span className="truncate text-xs font-semibold text-foreground">{who.name}</span>
                <span className="shrink-0 text-[12px] leading-4 text-muted-foreground">
                  {who.suffix ? `${who.suffix} · ` : ""}
                  {ago(comment.createdAt, now)}
                </span>
              </div>
              <Markdown text={comment.body} className="text-sm leading-[21px]" />
            </div>
          </div>
        );
      })}
      {(thread.viewerCanReply && replyAbility?.allowed) || thread.viewerCanResolve ? (
        <div className="flex flex-col gap-1.5 pr-3 pb-2.5 pl-11">
          <div className="flex items-center gap-2">
            {thread.viewerCanReply && replyAbility?.allowed ? (
              <Input placeholder="Reply" aria-label="Reply" value={reply} onChange={(event) => setReply(event.target.value)} onKeyDown={onKey} className="h-7 flex-1 text-xs" />
            ) : (
              <span className="flex-1" />
            )}
            {reply.trim() ? (
              <Button size="default" className="font-semibold" loading={send.isPending} onClick={() => send.mutate({})}>
                Reply
              </Button>
            ) : null}
            {thread.viewerCanResolve ? (
              <Button variant="ghost" loading={resolve.isPending} onClick={() => resolve.mutate({ resolved: !thread.isResolved })}>
                <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={1.7} data-icon="inline-start" className="size-3.5" />
                {thread.isResolved ? "Unresolve" : "Resolve"}
              </Button>
            ) : null}
          </div>
          <WriteError error={send.error} action="Reply" onThroughApp={() => send.mutate({ prefer: "app" })} />
          <WriteError error={resolve.error} action={thread.isResolved ? "Unresolve" : "Resolve"} onThroughApp={() => resolve.mutate({ resolved: !thread.isResolved, prefer: "app" })} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * A draft line comment (G3): "Add a comment on line 42", who it shows as on GitHub, Cancel and
 * Comment. Typing saves it as a draft a second after it stops, so Submit review can add it.
 */
export function DraftBox({ draft, autoFocus = !draft.saved && !draft.body }: { draft: DraftState; autoFocus?: boolean }) {
  const { api, where, page } = usePullScope();
  const drafts = useDrafts();
  const refresh = useRefresh();
  const ability = page.viewer.can.line_comment;
  const shows = showsAsText(page.viewer, ability);
  const post = useMutation({
    mutationFn: ({ prefer }: { prefer?: "app" }) =>
      api.comment(where.mountId, where.number, { body: draft.body.trim(), anchor: draft.anchor as DiffAnchor, commitId: page.headSha, ...(prefer ? { prefer } : {}) }),
    onSuccess: async () => {
      await drafts.discard(draft.id, { posted: true });
      refresh(["threads", "timeline"]);
    },
  });
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2.5 rounded-lg border border-border bg-background p-2.5" data-draft={draft.id}>
      <Textarea
        autoFocus={autoFocus}
        aria-label={draftLineText(draft.anchor)}
        placeholder={draftLineText(draft.anchor)}
        value={draft.body}
        onChange={(event) => drafts.change(draft.id, event.target.value)}
        className="min-h-[60px] rounded-md py-2 text-sm leading-[18px]"
      />
      <WriteError error={post.error} action="Comment" onThroughApp={() => post.mutate({ prefer: "app" })} />
      <div className="flex items-center gap-1.5">
        {shows ? (
          <>
            {ability?.actsAs === "person" ? <GithubMark className="size-3 opacity-70" /> : null}
            <span className="min-w-0 flex-1 truncate text-[12px] leading-4 text-muted-foreground">{shows}</span>
          </>
        ) : (
          <span className="flex-1" />
        )}
        <Button variant="ghost" disabled={post.isPending} onClick={() => void drafts.discard(draft.id)}>
          Cancel
        </Button>
        <Button
          className="px-3 font-semibold"
          disabled={!draft.body.trim() || !ability?.allowed}
          title={!ability?.allowed ? (ability?.reason ?? undefined) : undefined}
          loading={post.isPending}
          onClick={() => post.mutate({})}
        >
          Comment
        </Button>
      </div>
    </div>
  );
}
