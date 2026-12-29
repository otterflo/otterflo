import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { RadioGroup, RadioGroupItem } from "@otterflo/ui/components/radio-group";
import { toast } from "@otterflo/ui/components/sonner";
import { Spinner } from "@otterflo/ui/components/spinner";
import { StateLine } from "@otterflo/ui/components/state-line";
import { Textarea } from "@otterflo/ui/components/textarea";
import { UserIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { errorText, pullCandidatesQuery, pullKeys } from "@/features/github/pull/api";
import { PersonFace, WriteError } from "@/features/github/pull/bits";
import { useDrafts, usePullScope, useRefresh } from "@/features/github/pull/context";
import { canSubmitReview, choiceBlocked, personText, plural, REVIEW_CHOICES, showsAsText, type ReviewChoice } from "@/features/github/pull/format";
import type { PullPage, PullPerson } from "@/features/github/pull/types";
import { pageTime } from "@/lib/time";
import { reviewerLine } from "./change-view";

/** Everyone who was asked to look at it or did, one line each. */
export function ReviewerLines() {
  const { page, now = new Date() } = usePullScope();
  return page.reviewers.map((reviewer) => {
    const { mark, text, at } = reviewerLine(reviewer, page.viewer);
    return <StateLine key={reviewer.team?.slug ?? reviewer.person.login} mark={mark} icon={UserIcon} text={text} time={at ? pageTime(at, now) : undefined} />;
  });
}

const WORDS: Record<ReviewChoice, { label: string; hint: string }> = {
  comment: { label: "Comment", hint: "Say something, without a decision" },
  approve: { label: "Approve", hint: "It can be merged" },
  request_changes: { label: "Ask for changes", hint: "It shouldn't be merged like this" },
};

/**
 * What this person says about the whole change: some words, a decision, and the comments they wrote on
 * lines and haven't sent, which go with it. A decision they can't take says why.
 */
export function ReviewPanel({ onDone, startWith }: { onDone?: () => void; startWith?: { choice?: ReviewChoice; body?: string } }) {
  const { api, where, page } = usePullScope();
  const drafts = useDrafts();
  const refresh = useRefresh();
  const id = useId();
  // Words without a decision to begin with: nobody approves because they pressed Send too soon.
  const [choice, setChoice] = useState<ReviewChoice>(startWith?.choice ?? "comment");
  const [body, setBody] = useState(startWith?.body ?? "");
  const picked = REVIEW_CHOICES.find((one) => one.choice === choice)!;
  const send = useMutation({
    mutationFn: async ({ prefer }: { prefer?: "app" }) => {
      // What was typed on a line a moment ago goes with it too.
      await drafts.flush();
      return api.review(where.mountId, where.number, { event: picked.event, body: body.trim(), commitId: page.headSha, ...(prefer ? { prefer } : {}) });
    },
    onSuccess: () => {
      drafts.submitted();
      setBody("");
      refresh(["header", "threads", "reviews", "merge", "timeline"]);
      toast.success("Review sent");
      onDone?.();
    },
  });
  const ready = canSubmitReview(page.viewer, choice, body, drafts.count);
  return (
    <form
      aria-label="Your review"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !send.isPending) send.mutate({});
      }}
      className="flex min-w-0 flex-col gap-1.5"
    >
      <Textarea autoFocus aria-label="What you think of it" placeholder="What you think of it" value={body} maxLength={60_000} onChange={(event) => setBody(event.target.value)} className="min-h-[72px] rounded-lg" />
      <RadioGroup aria-label="Your decision" value={choice} onValueChange={(value) => setChoice(value as ReviewChoice)} className="gap-0.5">
        {REVIEW_CHOICES.map((one) => {
          const blocked = choiceBlocked(page.viewer, one.choice);
          return (
            <label
              key={one.choice}
              data-choice={one.choice}
              className={cn("flex items-start gap-2.5 rounded-md px-2 py-1.5", choice === one.choice ? "bg-selected" : blocked ? "cursor-not-allowed" : "hover:bg-accent has-focus-visible:bg-accent")}
            >
              <RadioGroupItem value={one.choice} disabled={Boolean(blocked)} aria-describedby={`${id}-${one.choice}`} className="mt-0.5" />
              <span className="flex min-w-0 flex-col">
                <span className={cn("text-sm", blocked ? "text-muted-foreground" : "text-foreground")}>{WORDS[one.choice].label}</span>
                <span id={`${id}-${one.choice}`} className="text-xs text-muted-foreground">
                  {blocked ?? WORDS[one.choice].hint}
                </span>
              </span>
            </label>
          );
        })}
      </RadioGroup>
      <WriteError error={send.error} action="Send" className="px-2" onThroughApp={() => send.mutate({ prefer: "app" })} />
      <div className="flex min-w-0 items-center gap-2 pt-0.5 pl-2">
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">
          {drafts.count > 0 ? `Your ${plural(drafts.count, "comment")} on ${drafts.count === 1 ? "a line" : "lines"} ${drafts.count === 1 ? "goes" : "go"} with it` : showsAsText(page.viewer, page.viewer.can[picked.action])}
        </span>
        <Button type="submit" shortcut="mod+enter" disabled={!ready} loading={send.isPending}>
          Send review
        </Button>
      </div>
    </form>
  );
}

/** Whom to ask for a review: the people GitHub allows, found by name. A click asks them. */
export function AskReviewPanel({ onDone }: { onDone?: () => void }) {
  const { api, where, page } = usePullScope();
  const queryClient = useQueryClient();
  const refresh = useRefresh();
  const [words, setWords] = useState("");
  const candidates = useQuery(pullCandidatesQuery(api, where, words.trim()));
  // Somebody who has looked already can be asked again: only who is asked right now can't.
  const asked = new Set(page.reviewers.filter((reviewer) => reviewer.state === "waiting").map((reviewer) => reviewer.person.login));
  const ask = useMutation({
    mutationFn: ({ login, prefer }: { login: string; prefer?: "app" }) => api.requestReviewers(where.mountId, where.number, { logins: [login], ...(prefer ? { prefer } : {}) }),
    onSuccess: ({ reviewers }) => {
      queryClient.setQueryData<PullPage>(pullKeys.page(where.workspaceId, where.mountId, where.number), (before) => (before ? { ...before, reviewers } : before));
      refresh(["timeline", "merge"]);
      onDone?.();
    },
  });
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Input autoFocus placeholder="Who should look at it?" aria-label="Who should look at it?" value={words} onChange={(event) => setWords(event.target.value)} />
      <Candidates
        loading={candidates.isPending}
        error={candidates.isError ? candidates.error : null}
        people={candidates.data?.people ?? []}
        asked={asked}
        searched={words.trim() !== ""}
        busy={ask.isPending}
        onPick={(login) => ask.mutate({ login })}
      />
      <WriteError error={ask.error} action="Ask" className="px-2 pb-1" onThroughApp={() => ask.variables && ask.mutate({ login: ask.variables.login, prefer: "app" })} />
    </div>
  );
}

export function Candidates({
  loading,
  error,
  people,
  asked,
  searched,
  busy,
  onPick,
}: {
  loading: boolean;
  error: unknown;
  people: readonly PullPerson[];
  asked: ReadonlySet<string>;
  searched: boolean;
  busy: boolean;
  onPick: (login: string) => void;
}) {
  if (loading) {
    return (
      <span className="flex h-8 items-center gap-2 px-2 text-xs text-muted-foreground">
        <Spinner variant="current" className="size-3.5" />
        Looking…
      </span>
    );
  }
  if (error) return <p className="px-2 py-2 text-xs text-destructive">{errorText(error)}</p>;
  if (people.length === 0) return <p className="px-2 py-2 text-xs text-muted-foreground">{searched ? "Nobody by that name can review here." : "Nobody else can review here."}</p>;
  return (
    <div className="flex max-h-60 flex-col overflow-y-auto">
      {people.map((person) => (
        <button
          key={person.login}
          type="button"
          disabled={asked.has(person.login) || busy}
          onClick={() => onPick(person.login)}
          className="flex h-8 shrink-0 items-center gap-2 rounded-md px-2 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent disabled:opacity-50"
        >
          <PersonFace person={person} size={20} />
          <span className="min-w-0 flex-1 truncate text-foreground">{personText(person)}</span>
          <span className="max-w-24 shrink-0 truncate text-xs text-muted-foreground">{asked.has(person.login) ? "Asked" : person.login}</span>
        </button>
      ))}
    </div>
  );
}
