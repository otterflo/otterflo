import { useQuery } from "@tanstack/react-query";
import { toast } from "@otterflo/ui/components/sonner";
import { cn } from "@otterflo/ui/lib/utils";
import { isApiError } from "@/lib/http/errors";
import { memorySuggestionsQuery, useMemoryMutation } from "./api";
import { pendingSuggestions, suggestionFrom, suggestionPlace } from "./rows";
import type { MemorySuggestion } from "./types";

/*
 * Ask first's suggestions (contracts/memory.md, "Suggested by Otterflo"): where a teamspace or
 * the workspace asks first, what Otterflo or an agent would have saved waits for someone who can
 * edit the file: the fact (editable before it goes in), where it came from, what it replaces, and
 * Add or Not now. What the Guide (features/guide/suggestions.tsx) and the Inbox share about them.
 */

/** Ask first's memory suggestions waiting for an answer, newest first. None while no scope asks first. */
export function useGuideMemorySuggestions(workspaceId: string): MemorySuggestion[] {
  const query = useQuery({ ...memorySuggestionsQuery(workspaceId), retry: false, refetchInterval: 60_000 });
  return pendingSuggestions(query.data);
}

/** Add and Not now on a suggestion, with the edited words when the person changed them. */
export function useAnswerSuggestion(workspaceId: string, item: MemorySuggestion) {
  const where = suggestionPlace(item);
  const add = useMemoryMutation(workspaceId, (client, text: string) => client.addSuggestion(workspaceId, item.id, text.trim() !== item.text ? { text: text.trim() } : {}), {
    onSuccess: () => toast.success(`Added to ${where}'s memory`, { description: "Agents working there use it from their next start." }),
    onError: (error) => toast.error(isApiError(error, "conflict") ? "It changed since this was suggested" : "Couldn't add it", { description: error.message }),
  });
  const dismiss = useMemoryMutation(workspaceId, (client, _: void) => client.dismissSuggestion(workspaceId, item.id), {
    onError: (error) => toast.error("Couldn't answer it", { description: error.message }),
  });
  return {
    busy: add.isPending || dismiss.isPending,
    adding: add.isPending,
    dismissing: dismiss.isPending,
    add: (text: string) => add.mutate(text),
    dismiss: () => dismiss.mutate(),
  };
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
