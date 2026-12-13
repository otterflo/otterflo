import { useQuery } from "@tanstack/react-query";
import { AgentLogo } from "@/lib/agents";
import { useState } from "react";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { toast } from "@otterflo/ui/components/sonner";
import { cn } from "@otterflo/ui/lib/utils";
import { initials } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { memorySuggestionsQuery, useMemoryMutation } from "./api";
import { pendingSuggestions, suggestionFrom, suggestionHeading, suggestionPlace } from "./rows";
import type { MemorySuggestion } from "./types";

/*
 * Ask first's suggestions (contracts/memory.md, "Suggested by Otterflo"): where a teamspace or
 * the workspace asks first, what Otterflo or an agent would have saved waits for someone who can
 * edit the file: the fact (editable before it goes in), where it came from, what it replaces, and
 * Add or Not now. The Guide's strip shows them beside instruction requests; the Inbox the same card.
 */

/** Ask first's memory suggestions waiting for an answer, newest first. None while no scope asks first. */
export function useGuideMemorySuggestions(workspaceId: string): MemorySuggestion[] {
  const query = useQuery({ ...memorySuggestionsQuery(workspaceId), retry: false, refetchInterval: 60_000 });
  return pendingSuggestions(query.data);
}

/** Add and Not now on a suggestion, with the edited words when the person changed them. */
export function useAnswerSuggestion(workspaceId: string, item: MemorySuggestion, onAnswered?: () => void) {
  const where = suggestionPlace(item);
  const add = useMemoryMutation(workspaceId, (client, text: string) => client.addSuggestion(workspaceId, item.id, text.trim() !== item.text ? { text: text.trim() } : {}));
  const dismiss = useMemoryMutation(workspaceId, (client, _: void) => client.dismissSuggestion(workspaceId, item.id));
  return {
    busy: add.isPending || dismiss.isPending,
    adding: add.isPending,
    dismissing: dismiss.isPending,
    add: (text: string) =>
      add.mutate(text, {
        onSuccess: () => {
          toast.success(`Added to ${where}'s memory`, { description: "Agents working there use it from their next start." });
          onAnswered?.();
        },
        onError: (error) =>
          toast.error(isApiError(error, "conflict") ? "It changed since this was suggested" : "Couldn't add it", {
            description: error.message,
          }),
      }),
    dismiss: () =>
      dismiss.mutate(undefined, {
        onSuccess: () => onAnswered?.(),
        onError: (error) => toast.error("Couldn't answer it", { description: error.message }),
      }),
  };
}

/** One suggestion's card, in the Guide's "Suggested by Otterflo" strip. */
export function MemorySuggestionCard({ workspaceId, item }: { workspaceId: string; item: MemorySuggestion }) {
  const [text, setText] = useState(item.text);
  const [editing, setEditing] = useState(false);
  const answer = useAnswerSuggestion(workspaceId, item);
  const from = suggestionFrom(item);
  const valid = text.trim().length > 0 && text.trim().length <= 280;
  return (
    <div className="flex items-center gap-3.5 rounded-xl bg-tint py-3.5 pr-3.5 pl-4">
      {item.from === "person" || item.from === "share" ? (
        <Avatar size="sm" aria-label={item.asker.person.name}>
          <AvatarFallback>{initials(item.asker.person.name)}</AvatarFallback>
        </Avatar>
      ) : (
        <AgentLogo agent={item.asker.agent ? { id: item.asker.agent.id, logo: item.asker.agent.id } : null} size={24} />
      )}
      <div className="flex min-w-0 grow flex-col gap-0.5">
        <span className="text-sm font-semibold text-foreground">{suggestionHeading(item)}</span>
        {editing ? (
          <Input
            autoFocus
            aria-label="What Otterflo should remember"
            value={text}
            maxLength={280}
            onChange={(event) => setText(event.target.value)}
            onBlur={() => setEditing(false)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                if (valid) answer.add(text);
              } else if (event.key === "Escape") {
                event.preventDefault();
                setText(item.text);
                setEditing(false);
              }
            }}
            className="h-7 bg-background text-sm"
          />
        ) : (
          <button
            type="button"
            title="Edit before adding"
            onClick={() => setEditing(true)}
            className="cursor-text rounded-sm text-left text-sm text-foreground outline-none hover:underline hover:decoration-border-focus hover:underline-offset-4 focus-visible:underline"
          >
            “{text}”
          </button>
        )}
        <SuggestionMeta item={item} from={from} />
      </div>
      <div className="flex shrink-0 gap-2">
        <Button loading={answer.adding} disabled={answer.busy || !valid} onClick={() => answer.add(text)}>
          Add
        </Button>
        <Button variant="ghost" loading={answer.dismissing} disabled={answer.busy} onClick={() => answer.dismiss()}>
          Not now
        </Button>
      </div>
    </div>
  );
}

/** "From HRTH-6 · Alex Morgan's run" and "Replaces: …", in gray under the fact. */
export function SuggestionMeta({ item, from, className }: { item: MemorySuggestion; from?: string | null; className?: string }) {
  const source = from === undefined ? suggestionFrom(item) : from;
  if (!source && !item.replaces) return null;
  return (
    <span className={cn("flex min-w-0 flex-col gap-0.5 text-xs text-muted-foreground", className)}>
      {source ? <span className="truncate">{source}</span> : null}
      {item.replaces ? <span className="truncate">Replaces: {item.replacesText ?? "an earlier fact"}</span> : null}
    </span>
  );
}
