import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { Field, FieldDescription, FieldLabel } from "@otterflo/ui/components/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { toast } from "@otterflo/ui/components/sonner";
import { Textarea } from "@otterflo/ui/components/textarea";
import { Alert02Icon, HugeiconsIcon, LockIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { composing } from "@/lib/composing";
import { isApiError } from "@/lib/http/errors";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { useCanWrite } from "@/features/files/use-teams";
import { canManageWorkspace } from "@/features/settings/permissions";
import { useOwnTeams } from "@/features/side-panel/team-filter";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { memoryPartsQuery, useMemoryMutation } from "./api";
import { SourceLink } from "./memory-row";
import { looksChanged, looksLikeSecret, SECRET_WARNING, type GuidePlace } from "./model";
import { memoryPlaces, placeKeyOf, type MemoryPlace } from "./places";
import { sourceStory } from "./rows";
import type { Memory } from "./types";

/*
 * Remember something, and Edit memory (contracts/memory.md, "UI contract"; the founder, 2026-12-08:
 * "better as a popup than inline"): one dialog for both, so adding and editing look alike.
 *
 * - Remember something: where it goes (preset to the part it was opened from: How we work, a
 *   teamspace or one of its projects, Just for you), the fact in plain words, and who reads it.
 *   A member's How we work is a suggestion the owners and admins answer.
 * - Edit memory: the same fact's words, and where they came from; "It changed" moves the old words to
 *   Past, checked when a date or a number differs.
 *
 * A fact that looks like a password or key is held back with the API's words, before and after
 * saving. ⌘↵ saves, Esc closes.
 */

/** `changed`: opened as "It changed": the old words go to Past unless the person unchecks it. */
export type MemoryDialogState = { kind: "add"; place: GuidePlace } | { kind: "edit"; memory: Memory; changed?: boolean } | null;

const MAX = 280;

export function MemoryDialog({ workspaceId, state, onClose }: { workspaceId: string; state: MemoryDialogState; onClose: () => void }) {
  return (
    <Dialog open={state !== null} onOpenChange={(open) => !open && onClose()}>
      {state ? <MemoryForm key={state.kind === "edit" ? `edit:${state.memory.id}` : `add:${placeKeyOf(state.place)}`} workspaceId={workspaceId} state={state} onClose={onClose} /> : null}
    </Dialog>
  );
}

/** The places this person can remember something in, in the Guide's order. */
export function useMemoryPlaces(workspaceId: string): MemoryPlace[] {
  const { workspace } = useActiveWorkspace();
  const teams = useOwnTeams().data;
  const parts = useQuery({ ...memoryPartsQuery(workspaceId), retry: false });
  const canWrite = useCanWrite();
  return memoryPlaces({
    workspaceName: workspace.name,
    canManage: canManageWorkspace(workspace.role),
    teams: teams ?? [],
    canWrite: (team: Team) => canWrite(team.rootId),
    parts: parts.data?.parts ?? [],
  });
}

function MemoryForm({ workspaceId, state, onClose }: { workspaceId: string; state: Exclude<MemoryDialogState, null>; onClose: () => void }) {
  const fieldId = useId();
  const whereId = useId();
  const places = useMemoryPlaces(workspaceId);
  const editing = state.kind === "edit" ? state.memory : null;
  const initial = editing?.text ?? "";
  const [draft, setDraft] = useState(initial);
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const [changed, setChanged] = useState<boolean | null>(state.kind === "edit" && state.changed ? true : null);
  const [refusal, setRefusal] = useState<string | null>(null);

  const presetKey = editing ? placeKeyOf(editing) : placeKeyOf(state.kind === "add" ? state.place : { scope: "personal" });
  const place = places.find((item) => item.key === (pickedKey ?? presetKey)) ?? (editing ? null : (places[0] ?? null));
  const text = draft.trim();
  const secret = looksLikeSecret(text);
  const isChanged = changed ?? looksChanged(initial, draft);
  const over = text.length > MAX;
  const ready = text.length > 0 && !over && !secret && (editing ? text !== initial.trim() : Boolean(place));

  const save = useMemoryMutation(workspaceId, async (client, input: { text: string; changed: boolean }): Promise<"added" | "suggested" | "saved"> => {
    if (editing) {
      await client.edit(workspaceId, editing.id, { text: input.text, ...(input.changed ? { changed: true } : {}) });
      return "saved";
    }
    if (!place) throw new Error("Pick where it goes.");
    if (place.suggest) {
      await client.suggest(workspaceId, { ...place.target, text: input.text });
      return "suggested";
    }
    await client.add(workspaceId, { ...place.target, text: input.text });
    return "added";
  });

  const submit = () => {
    if (!ready || save.isPending) return;
    setRefusal(null);
    save.mutate(
      { text, changed: Boolean(editing) && isChanged },
      {
        onSuccess: (outcome) => {
          onClose();
          if (outcome === "saved") toast.success(isChanged ? "Saved, and kept the old one in Past" : "Saved the new words");
          else if (outcome === "suggested") toast.success("Suggested it", { description: "Owners and admins add it or not." });
          else toast.success(`Otterflo will remember it${place?.target.scope === "personal" ? "" : ` for ${place?.label ?? "them"}`}`, { description: "Agents use it from their next start." });
        },
        onError: (error) => {
          // The API's own words for a fact it won't keep stay in the dialog, beside the text.
          if (isApiError(error, "memory_refused") || isApiError(error, "memory_full")) setRefusal(error.message);
          else if (isApiError(error, "conflict")) toast.error("It changed while you edited", { description: error.message });
          else toast.error(editing ? "Couldn't save it" : "Couldn't add it", { description: error.message });
        },
      },
    );
  };

  const warning = secret ? SECRET_WARNING : refusal;
  return (
    <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-[480px]">
      <DialogHeader>
        <DialogTitle>{editing ? "Edit memory" : "Remember something"}</DialogTitle>
      </DialogHeader>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Field>
          <FieldLabel id={whereId}>Where</FieldLabel>
          {editing ? (
            <span className="flex h-7 items-center">{place ? <PlaceLabel place={place} /> : <span className="text-sm text-muted-foreground">{editing.path}</span>}</span>
          ) : (
            <PlacePicker places={places} value={place} labelId={whereId} onChange={(next) => setPickedKey(next.key)} />
          )}
        </Field>
        <Field>
          <FieldLabel htmlFor={fieldId}>{editing ? "The fact" : "What should Otterflo remember?"}</FieldLabel>
          <Textarea
            id={fieldId}
            autoFocus
            value={draft}
            placeholder="Launch emails go out on Thursdays at 9 AM."
            aria-invalid={Boolean(warning) || over || undefined}
            onChange={(event) => {
              setDraft(event.target.value);
              setRefusal(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !composing(event.nativeEvent)) {
                event.preventDefault();
                submit();
              }
            }}
            className="max-h-[200px] min-h-[84px] text-sm leading-5"
          />
          {warning ? (
            <p role="alert" className="flex items-start gap-1.5 text-xs text-warning">
              <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="mt-px size-3.5 shrink-0" />
              {warning}
            </p>
          ) : null}
          <FieldDescription className="flex items-start gap-3">
            <span className="min-w-0 flex-1">{editing ? `Was “${initial}”` : (place?.hint ?? "Pick where it goes.")}</span>
            <span className={cn("shrink-0 tabular-nums", over && "font-medium text-destructive")}>
              {text.length}/{MAX}
            </span>
          </FieldDescription>
        </Field>
        {editing ? (
          <>
            <label className="flex cursor-default items-center gap-2 text-sm text-foreground">
              <Checkbox checked={isChanged} onCheckedChange={(next) => setChanged(next === true)} disabled={text === initial.trim()} />
              It changed (keep the old one in Past)
            </label>
            <div className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
              {sourceStory(editing)}
              {editing.source ? <SourceLink memory={editing} /> : null}
            </div>
          </>
        ) : null}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
          <Button type="submit" shortcut="mod+enter" loading={save.isPending} disabled={!ready}>
            {!editing && place?.suggest ? "Suggest" : "Save"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

/** "Where": How we work, each teamspace (its projects under it), Just for you with the lock. */
function PlacePicker({ places, value, labelId, onChange }: { places: readonly MemoryPlace[]; value: MemoryPlace | null; labelId: string; onChange: (place: MemoryPlace) => void }) {
  const byKey = new Map(places.map((place) => [place.key, place]));
  return (
    <Select
      value={value?.key ?? null}
      onValueChange={(key) => {
        const place = byKey.get(String(key));
        if (place) onChange(place);
      }}
      items={Object.fromEntries(places.map((place) => [place.key, place.label]))}
    >
      <SelectTrigger aria-labelledby={labelId} className="w-full">
        <SelectValue placeholder="Pick a place">
          {(key: string | null) => (key && byKey.get(key) ? <PlaceLabel place={byKey.get(key)!} /> : <span className="text-muted-foreground">Pick a place</span>)}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {places.map((place) => (
          <SelectItem key={place.key} value={place.key}>
            <PlaceLabel place={place} />
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function PlaceLabel({ place }: { place: MemoryPlace }) {
  const { workspace } = useActiveWorkspace();
  return (
    <span className={cn("flex min-w-0 items-center gap-2 text-sm", place.project && "pl-0.5")}>
      {place.target.scope === "personal" ? (
        <HugeiconsIcon icon={LockIcon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      ) : place.target.scope === "workspace" ? (
        <WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={16} className="size-4 rounded-[4px] text-[8px]" />
      ) : (
        <TeamFolderSquare team={place.team} size={16} />
      )}
      <span className="truncate">{place.label}</span>
      {place.suggest ? <span className="shrink-0 text-xs text-muted-foreground">Suggest</span> : null}
    </span>
  );
}
