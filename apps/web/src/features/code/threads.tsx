import { useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AskButton, askable } from "@otterflo/ui/components/ask-button";
import { Button } from "@otterflo/ui/components/button";
import { pointedRing } from "@otterflo/ui/components/pointed";
import { ArrowDown01Icon, CheckmarkCircle02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { DiffAnnotation } from "@/features/diff";
import { pullKeys } from "@/features/github/pull/api";
import { PersonFace, WriteError } from "@/features/github/pull/bits";
import { useDrafts, usePullScope, useRefresh, type DraftState } from "@/features/github/pull/context";
import { draftLineText, personLabel, personText, plural } from "@/features/github/pull/format";
import type { PullPerson, PullThreads, ReviewThread } from "@/features/github/pull/types";
import { Markdown } from "@/lib/markdown";
import { wordsAfter } from "@/lib/tab-words";
import { pageTime } from "@/lib/time";
import { commentName } from "./change-parts";
import { CommentField } from "./comment-field";
import { usePart } from "./pointing";

/*
 * What people and agents write on lines of a change: a thread with its answers, and a comment that
 * nobody has seen yet. They lie on the band under their line, and in the change's comments.
 */

/** Everything written on lines, for the lines to draw: what was sent, then what this person hasn't sent yet. */
export function useAnnotations(threads: PullThreads | undefined): readonly DiffAnnotation[] {
  const { list } = useDrafts();
  return useMemo(
    () => [
      ...(threads?.threads ?? []).map((thread) => ({ id: `thread:${thread.id}`, anchor: thread.anchor, outdated: thread.isOutdated, render: () => <Thread thread={thread} /> })),
      ...list.map((draft) => ({ id: `draft:${draft.id}`, anchor: draft.anchor, render: () => <DraftComment draft={draft} /> })),
    ],
    [threads, list],
  );
}

/** One comment: who, when, what. A person's through the app says so, and an agent's says for whom. */
export function Comment({ by, at, body, place, tools }: { by: PullPerson | null; at: string; body: string; place?: ReactNode; tools?: ReactNode }) {
  const { now = new Date() } = usePullScope();
  const { name, suffix } = personLabel(by);
  return (
    <div className="flex min-w-0 gap-2.5">
      <PersonFace person={by} size={22} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-h-[22px] min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          <span className="min-w-0 truncate font-medium text-foreground">{name}</span>
          {suffix ? <span className="shrink-0">{suffix}</span> : null}
          {place ? <span className="min-w-0 truncate">{place}</span> : null}
          <time dateTime={at} className="shrink-0">
            {pageTime(at, now)}
          </time>
          {tools ? <span className="ml-auto flex h-5 items-center">{tools}</span> : null}
        </div>
        <Markdown text={body} className="text-sm leading-5 wrap-anywhere" />
      </div>
    </div>
  );
}

/**
 * A thread on a line: its comments, a line to answer in, and Resolve. A resolved one is one line until
 * somebody opens it. `place` names its line where it isn't drawn under it.
 */
export function Thread({ thread, place, startOpen = !thread.isResolved }: { thread: ReviewThread; place?: ReactNode; startOpen?: boolean }) {
  const { api, where, page } = usePullScope();
  const queryClient = useQueryClient();
  const refresh = useRefresh();
  const [open, setOpen] = useState(startOpen);
  const [answer, setAnswer] = useState("");
  const first = thread.comments[0];
  const { pointed, onAsk, here } = usePart({ kind: "comment", id: thread.id, name: commentName(personLabel(first?.author).name), text: first?.body ?? "" });

  const putThread = (next: ReviewThread) =>
    queryClient.setQueryData<PullThreads>(pullKeys.threads(where.workspaceId, where.mountId, where.number), (before) =>
      before ? { ...before, threads: before.threads.map((one) => (one.id === next.id ? next : one)) } : before,
    );
  const send = useMutation({
    mutationFn: ({ words, prefer }: { words: string; prefer?: "app" }) => api.reply(where.mountId, where.number, thread.id, { body: words.trim(), ...(prefer ? { prefer } : {}) }),
    onSuccess: ({ comment }, { words }) => {
      putThread({ ...thread, comments: [...thread.comments, comment] });
      setAnswer((now) => wordsAfter(now, words));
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

  if (thread.isResolved && !open) {
    return (
      <button
        type="button"
        aria-expanded={false}
        onClick={() => setOpen(true)}
        data-thread={thread.id}
        className="flex h-8 w-full min-w-0 items-center gap-2 rounded-md text-left text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
      >
        <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 text-tag-green-foreground" />
        <span className="shrink-0 text-foreground">Resolved</span>
        {thread.resolvedBy ? <span className="shrink-0">by {personText(thread.resolvedBy)}</span> : null}
        <span dir="auto" className="min-w-0 flex-1 truncate">
          {first?.body.replace(/\s+/g, " ")}
        </span>
        <span className="shrink-0">{plural(thread.comments.length, "comment")}</span>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 -rotate-90" />
      </button>
    );
  }

  const mayAnswer = thread.viewerCanReply && page.viewer.can.reply?.allowed;
  const word = thread.isResolved ? "Open it again" : "Resolve";
  return (
    <div data-thread={thread.id} data-pointed={pointed ? "" : undefined} className={cn(askable, "flex min-w-0 flex-col gap-3 rounded-md", pointed && cn(pointedRing, "outline-offset-4"))}>
      {thread.isOutdated ? <p className="text-xs text-muted-foreground">Line {thread.anchor.line} changed since this was written.</p> : null}
      {thread.comments.map((comment, index) => (
        <Comment
          key={comment.id}
          by={comment.author}
          at={comment.createdAt}
          body={comment.body}
          place={index === 0 ? place : null}
          tools={index === 0 && onAsk ? <AskButton place="line" onAsk={onAsk} /> : null}
        />
      ))}
      {mayAnswer || thread.viewerCanResolve ? (
        <div className="flex min-w-0 items-start gap-2 pl-8">
          {mayAnswer ? (
            <CommentField low label="Answer" send="Answer" value={answer} onChange={setAnswer} onSend={() => send.mutate({ words: answer })} viewer={page.viewer} ability={page.viewer.can.reply} sending={send.isPending} className="flex-1">
              <WriteError error={send.error} action="Answer" onThroughApp={() => send.mutate({ words: answer, prefer: "app" })} />
            </CommentField>
          ) : (
            <span className="flex-1" />
          )}
          {thread.viewerCanResolve ? (
            <Button variant="ghost" className="mt-1.5" loading={resolve.isPending} onClick={() => resolve.mutate({ resolved: !thread.isResolved })}>
              {word}
            </Button>
          ) : null}
        </div>
      ) : null}
      <WriteError error={resolve.error} action={word} className="pl-8" onThroughApp={() => resolve.mutate({ resolved: !thread.isResolved, prefer: "app" })} />
      {here ? <div className="pl-8">{here}</div> : null}
    </div>
  );
}

/**
 * A comment on a line that only its writer sees until they send it, or until it goes out with their
 * review. What is typed is kept a second after the last key.
 */
export function DraftComment({ draft, autoFocus = !draft.saved && !draft.body }: { draft: DraftState; autoFocus?: boolean }) {
  const { api, where, page } = usePullScope();
  const drafts = useDrafts();
  const refresh = useRefresh();
  const ability = page.viewer.can.line_comment;
  const written = useRef(draft.body);
  written.current = draft.body;
  const post = useMutation({
    mutationFn: ({ words, prefer }: { words: string; prefer?: "app" }) =>
      api.comment(where.mountId, where.number, { body: words.trim(), anchor: draft.anchor, commitId: page.headSha, ...(prefer ? { prefer } : {}) }),
    onSuccess: async (_, { words }) => {
      const left = wordsAfter(written.current, words);
      if (left) drafts.change(draft.id, left);
      else await drafts.discard(draft.id, { posted: true });
      refresh(["threads", "timeline"]);
    },
  });
  return (
    <CommentField
      autoFocus={autoFocus}
      label={draftLineText(draft.anchor)}
      value={draft.body}
      onChange={(body) => drafts.change(draft.id, body)}
      onSend={() => post.mutate({ words: draft.body })}
      onCancel={() => void drafts.discard(draft.id)}
      viewer={page.viewer}
      ability={ability}
      sending={post.isPending}
    >
      <WriteError error={post.error} action="Comment" onThroughApp={() => post.mutate({ words: draft.body, prefer: "app" })} />
    </CommentField>
  );
}
