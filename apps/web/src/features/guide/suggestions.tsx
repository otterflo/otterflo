import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Face } from "@otterflo/ui/components/face";
import { Input } from "@otterflo/ui/components/input";
import { toast } from "@otterflo/ui/components/sonner";
import { Tag } from "@otterflo/ui/components/tag";
import { instructionKeys, instructionsApi, instructionsInboxQuery } from "@/features/instructions/api";
import type { InstructionsRequest } from "@/features/instructions/types";
import { suggestionHeading } from "@/features/memory/rows";
import { SuggestionMeta, useAnswerSuggestion, useGuideMemorySuggestions } from "@/features/memory/suggestion-card";
import type { MemorySuggestion } from "@/features/memory/types";
import { BUILT_IN_AGENT_ID } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { composing } from "@/lib/composing";
import { at } from "@/lib/links";
import { GuideSection } from "./guide-section";
import { guideSuggestions, suggestionQuote, suggestionTitle } from "./model";

/*
 * What agents and people suggest for the Guide and only this person can answer: changes to the
 * instructions, and where agents ask first the facts they would have saved. The newest three show; all of
 * them are in the Inbox too.
 */

const SHOWN = 3;

export function Suggestions() {
  const { workspace } = useActiveWorkspace();
  // Only owners and admins answer; for everyone else the list holds none of these.
  const open = useQuery({ ...instructionsInboxQuery(workspace.id, "open"), retry: false, refetchInterval: 60_000 }).data;
  const memories = useGuideMemorySuggestions(workspace.id);
  const waiting = [
    ...guideSuggestions(open ?? []).map((item) => ({ at: item.createdAt, row: <InstructionSuggestion key={item.id} item={item} /> })),
    ...memories.map((item) => ({ at: item.createdAt, row: <MemorySuggestionRow key={item.id} item={item} /> })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  if (waiting.length === 0) return null;
  const more = waiting.length - SHOWN;
  return (
    <GuideSection title="Suggested" note={<Tag tone="amber">Waiting for you</Tag>} ends="rows">
      {waiting.slice(0, SHOWN).map(({ row }) => row)}
      {more > 0 ? (
        <Link {...at.inbox()} className="self-start pt-2.5 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
          {more === 1 ? "1 more waits" : `${more} more wait`} in your Inbox.
        </Link>
      ) : null}
    </GuideSection>
  );
}

/** Who suggests what, in its own words, with Add and Not now. */
function SuggestionRow({ face, title, busy, adding, dismissing, canAdd = true, onAdd, onDismiss, children }: { face: ReactNode; title: string; busy: boolean; adding: boolean; dismissing: boolean; canAdd?: boolean; onAdd: () => void; onDismiss: () => void; children: ReactNode }) {
  return (
    <div role="group" aria-label={title} className="flex flex-wrap items-start gap-x-3 gap-y-2 border-b border-line-subtle py-3">
      <span className="mt-1 shrink-0">{face}</span>
      <div className="flex min-w-56 flex-1 flex-col gap-0.5">
        <span className="text-[12px] leading-4 text-muted-foreground">{title}</span>
        {children}
      </div>
      <div className="mt-0.5 flex shrink-0 items-center gap-1.5">
        <Button variant="outline" loading={adding} disabled={busy || !canAdd} onClick={onAdd}>
          Add
        </Button>
        <Button variant="ghost" loading={dismissing} disabled={busy} onClick={onDismiss}>
          Not now
        </Button>
      </div>
    </div>
  );
}

const WORDS = "text-[15px] leading-[22px] text-foreground wrap-anywhere";

function InstructionSuggestion({ item }: { item: InstructionsRequest }) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const settle = () => void queryClient.invalidateQueries({ queryKey: instructionKeys.all(workspace.id) });
  const where = item.scope === "team" ? (item.team?.name ?? "the team folder") : "How we work";
  const add = useMutation({
    mutationFn: () => instructionsApi.approve(workspace.id, item.id),
    onSuccess: () => toast.success(`Added to ${where}`, { description: "Agents read it from their next start." }),
    onError: (error) => toast.error("Couldn't add it", { description: error.message }),
    onSettled: settle,
  });
  const dismiss = useMutation({
    mutationFn: () => instructionsApi.deny(workspace.id, item.id),
    onError: (error) => toast.error("Couldn't answer it", { description: error.message }),
    onSettled: settle,
  });
  const { agent, person } = item.asker;
  return (
    <SuggestionRow
      face={agent ? <Face aria-hidden agent={{ harness: agent.id, name: agent.name }} /> : <Face aria-hidden name={person.name} />}
      title={suggestionTitle(item)}
      busy={add.isPending || dismiss.isPending}
      adding={add.isPending}
      dismissing={dismiss.isPending}
      onAdd={() => add.mutate()}
      onDismiss={() => dismiss.mutate()}
    >
      <span className={WORDS}>“{suggestionQuote(item)}”</span>
    </SuggestionRow>
  );
}

/** A fact an agent would have saved. Its words can be put right before it goes in. */
function MemorySuggestionRow({ item }: { item: MemorySuggestion }) {
  const { workspace } = useActiveWorkspace();
  const [text, setText] = useState(item.text);
  const [editing, setEditing] = useState(false);
  const answer = useAnswerSuggestion(workspace.id, item);
  const isValid = text.trim().length > 0 && text.trim().length <= 280;
  const isPersons = item.from === "person" || item.from === "share";
  const agent = item.asker.agent ?? { id: BUILT_IN_AGENT_ID, name: "Otterflo" };
  return (
    <SuggestionRow
      face={isPersons ? <Face aria-hidden name={item.asker.person.name} /> : <Face aria-hidden agent={{ harness: agent.id, name: agent.name }} />}
      title={suggestionHeading(item)}
      busy={answer.busy}
      adding={answer.adding}
      dismissing={answer.dismissing}
      canAdd={isValid}
      onAdd={() => answer.add(text)}
      onDismiss={() => answer.dismiss()}
    >
      {editing ? (
        <Input
          autoFocus
          aria-label="What Otterflo should remember"
          value={text}
          maxLength={280}
          onChange={(event) => setText(event.target.value)}
          onBlur={() => setEditing(false)}
          onKeyDown={(event) => {
            if (composing(event.nativeEvent)) return;
            if (event.key === "Enter") {
              event.preventDefault();
              if (isValid) answer.add(text);
            } else if (event.key === "Escape") {
              event.preventDefault();
              setText(item.text);
              setEditing(false);
            }
          }}
        />
      ) : (
        <button
          type="button"
          title="Edit before adding"
          onClick={() => setEditing(true)}
          className={`${WORDS} cursor-text rounded-sm text-left outline-none hover:underline hover:decoration-border-focus hover:underline-offset-4 focus-visible:underline`}
        >
          “{text}”
        </button>
      )}
      <SuggestionMeta item={item} />
    </SuggestionRow>
  );
}
