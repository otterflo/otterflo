import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { DialogClose, DialogContent, DialogDescription, DialogTitle } from "@otterflo/ui/components/dialog";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { Switch } from "@otterflo/ui/components/switch";
import { Folder01Icon, HugeiconsIcon, LockIcon, UserMultipleIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { AccountNameField, chosenName } from "../account-name";
import { appPageQuery, defaultNameQuery } from "../api";
import { keyCopy, keyProblem } from "../api-key";
import { ProviderTile } from "../provider-tile";
import type { CatalogEntry, ConnectMode } from "../types";
import { firstName, ruleChips } from "./marketplace";

/** The request a connect answers (P14's "For Sam's request in Marketing"). */
export interface ConnectRequest {
  id: string;
  by: string;
  team: { teamId: string; name: string } | null;
}

export interface WhoSignsInChoice {
  mode: ConnectMode;
  /** The team folders switched on. */
  teamIds: string[];
  /** A pasted key, for a provider that connects with one. */
  apiKey: string | null;
  /** Change, in the rules box: open the account's rules once it connects. */
  rulesNext: boolean;
  /** The name the person gave the account connected now; undefined: the default. */
  name?: string;
}

/** The team folders P14 starts with on before the folders load: the request's, then any picked ahead (a team's Plugins). Every folder is added once they load, unless some were picked ahead. */
export function initialFolders(request: ConnectRequest | null | undefined, preset: readonly string[] = []): string[] {
  return [...new Set([...(request?.team ? [request.team.teamId] : []), ...preset])];
}

/** Team folders in P14's order: the requested one first, General next, then by name. */
export function folderOrder(teams: readonly Team[], requestedId: string | null): Team[] {
  return [...teams].sort(
    (a, b) => Number(b.id === requestedId) - Number(a.id === requestedId) || Number(b.isGeneral) - Number(a.isGeneral) || a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
  );
}

/** "You'll sign in on HubSpot next", for each way. */
export function nextLine(mode: ConnectMode, name: string, keyed: boolean, inFolder: boolean): string {
  if (keyed) return mode === "shared" ? `The key goes to Otterflo Cloud only` : inFolder ? `You'll paste your own key next` : "Each person adds their own key";
  if (mode === "shared") return `You'll sign in on ${name} next`;
  return inFolder ? `You'll sign in on ${name} next, as yourself` : "Each person signs in from their Plugins home";
}

/**
 * P14 (contracts/lookups.md, "The connect dialog"): who signs in (one shared account, or each
 * person), the team folders that use it (a request's starts on, "Requested"), a summary of the
 * agent rules, then the hand-off. Owners and admins; members connect their own as before.
 */
export function WhoSignsIn({
  entry,
  request,
  presetTeams,
  keyed,
  busy,
  problem,
  nameProblem = null,
  onContinue,
  onNameChange,
}: {
  entry: CatalogEntry;
  request?: ConnectRequest | null;
  presetTeams?: readonly string[];
  keyed: boolean;
  busy: boolean;
  problem: string | null;
  /** The API's words about the name, under its field. */
  nameProblem?: string | null;
  onContinue: (choice: WhoSignsInChoice) => void;
  onNameChange?: () => void;
}) {
  const { workspace } = useActiveWorkspace();
  const teams = useQuery(teamsQuery(workspace.id));
  const page = useQuery({ ...appPageQuery(workspace.id, entry.provider), enabled: entry.kind === "account" });
  const [mode, setMode] = useState<ConnectMode>("shared");
  const [on, setOn] = useState<string[]>(() => initialFolders(request, presetTeams));
  // Every team folder starts on (founder, 2026-12-21), once they load; opened from one team
  // folder's Plugins, only that folder does.
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !teams.data || presetTeams?.length) return;
    seeded.current = true;
    setOn((now) => [...new Set([...now, ...teams.data!.map((team) => team.id)])]);
  }, [teams.data]);
  const [missing, setMissing] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [keyMessage, setKeyMessage] = useState<string | null>(null);
  const [rulesNext, setRulesNext] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const keyId = useId();
  const folders = folderOrder(teams.data ?? [], request?.team?.teamId ?? null);
  const inFolder = folders.some((team) => on.includes(team.id) && (team.isMember || team.isGeneral));
  const chips = ruleChips(page.data?.apis);
  const askingKey = keyed && (mode === "shared" || inFolder);
  // One account connects now: the shared one, or the person's own when they are in a folder switched on.
  const naming = mode === "shared" || inFolder;
  const nameOwner = mode === "shared" ? "workspace" : "me";
  const suggested = useQuery({ ...defaultNameQuery(workspace.id, entry.provider, nameOwner), enabled: naming });
  const submit = () => {
    if (on.length === 0) {
      setMissing(true);
      return;
    }
    if (askingKey) {
      const wrong = keyProblem(apiKey);
      setKeyMessage(wrong);
      if (wrong) return;
    }
    onContinue({ mode, teamIds: on, apiKey: askingKey ? apiKey.trim() : null, rulesNext, name: naming ? chosenName(name, suggested.data?.name) : undefined });
  };
  return (
    <DialogContent className="gap-0 p-0 sm:max-w-[520px]">
      <div className="flex items-center gap-3 px-5 pt-[18px] pb-3.5 pr-12">
        <ProviderTile provider={entry.provider} name={entry.name} group={entry.group} size={32} />
        <div className="flex min-w-0 flex-col">
          <DialogTitle className="font-sans text-reading leading-[22px] font-semibold tracking-normal">Connect {entry.name}</DialogTitle>
          <DialogDescription className="text-[12px] leading-4 text-muted-foreground">
            {request ? `For ${firstName(request.by)}'s request${request.team ? ` in ${request.team.name}` : ""}` : "Agents use it under your rules"}
          </DialogDescription>
        </div>
      </div>
      <div className="flex flex-col gap-2 px-5 pb-4">
        <span className="text-xs font-semibold text-foreground">Who signs in</span>
        <div role="radiogroup" aria-label="Who signs in" className="flex gap-2">
          <WayCard
            checked={mode === "shared"}
            onCheck={() => {
              // A name typed for the other way's account doesn't carry over.
              if (mode !== "shared") setName(null);
              setMode("shared");
            }}
            icon={
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} aria-hidden className="size-[18px]">
                <rect x="3" y="6" width="18" height="13" rx="2.5" />
                <path d="M8 6V4h8v2M3 11h18" />
              </svg>
            }
            title="One shared account"
            line="Agents use your login for everyone in the folder"
          />
          <WayCard
            checked={mode === "each_person"}
            onCheck={() => {
              // A name typed for the other way's account doesn't carry over.
              if (mode !== "each_person") setName(null);
              setMode("each_person");
            }}
            icon={<HugeiconsIcon icon={UserMultipleIcon} strokeWidth={1.7} aria-hidden className="size-[18px]" />}
            title="Each person signs in"
            line="Agents act as whoever asked, and see only what they can"
          />
        </div>
      </div>
      <div className="flex flex-col gap-2 px-5 pb-4">
        <span className="flex items-baseline gap-2">
          <span className="text-xs font-semibold text-foreground">Team folders</span>
          <span className="text-[12px] leading-4 text-muted-foreground">Who can use it</span>
        </span>
        <div className={cn("flex max-h-[200px] flex-col overflow-y-auto rounded-[10px] border", missing && on.length === 0 ? "border-destructive" : "border-border")}>
          {folders.map((team) => {
            const checked = on.includes(team.id);
            const id = `folder-${team.id}`;
            return (
              <label key={team.id} htmlFor={id} className="flex h-10 shrink-0 cursor-pointer items-center gap-2.5 border-b border-border px-3 last:border-b-0">
                <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.7} aria-hidden className="size-[15px] shrink-0 text-foreground" />
                <span className="min-w-0 flex-1 truncate text-xs text-foreground">{team.name}</span>
                {request?.team?.teamId === team.id ? <span className="text-[12px] leading-4 text-muted-foreground">Requested</span> : null}
                <Switch
                  id={id}
                  checked={checked}
                  onCheckedChange={(next) => {
                    setOn((previous) => (next ? [...previous, team.id] : previous.filter((teamId) => teamId !== team.id)));
                    setMissing(false);
                  }}
                />
              </label>
            );
          })}
          {teams.isPending ? <span className="h-10 px-3 text-xs leading-10 text-muted-foreground">Loading folders…</span> : null}
        </div>
        {missing && on.length === 0 ? <FieldError>Turn on at least one team folder.</FieldError> : null}
      </div>
      {naming ? (
        <AccountNameField
          className="px-5 pb-4"
          workspaceId={workspace.id}
          provider={entry.provider}
          owner={nameOwner}
          value={name}
          error={nameProblem}
          onChange={(next) => {
            setName(next);
            onNameChange?.();
          }}
        />
      ) : null}
      {askingKey ? (
        <div className="flex flex-col gap-1.5 px-5 pb-4">
          <label htmlFor={keyId} className="text-xs font-semibold text-foreground">
            {keyCopy(entry.name).label}
          </label>
          <Input
            id={keyId}
            type="password"
            autoComplete="off"
            value={apiKey}
            aria-invalid={!!keyMessage}
            onChange={(event) => {
              setApiKey(event.target.value);
              setKeyMessage(null);
            }}
          />
          <span className={cn("text-[12px] leading-4", keyMessage ? "text-destructive" : "text-muted-foreground")}>{keyMessage ?? keyCopy(entry.name).hint}</span>
        </div>
      ) : null}
      <div className="mx-5 mb-[18px] flex items-center gap-2.5 rounded-[10px] border border-border bg-sidebar px-3 py-2.5">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="text-xs font-semibold text-foreground">Agent rules</span>
          <span className="flex flex-wrap items-center gap-1.5">
            {chips.length ? (
              chips.map((chip) => (
                <span
                  key={chip.label}
                  className={cn(
                    "rounded-[6px] px-[7px] text-[12px] leading-5 font-medium",
                    chip.tone === "success" ? "bg-success/10 text-success" : chip.tone === "warning" ? "bg-warning/10 text-warning" : "bg-subtle text-muted-foreground",
                  )}
                >
                  {chip.label}
                </span>
              ))
            ) : (
              <span className="text-[12px] leading-5 text-muted-foreground">Reads run, changes ask first</span>
            )}
          </span>
        </div>
        <button
          type="button"
          aria-pressed={rulesNext}
          onClick={() => setRulesNext((value) => !value)}
          className="shrink-0 rounded-sm text-xs font-medium text-primary outline-none hover:text-primary-hover focus-visible:bg-accent"
          title="Change them once it's connected"
        >
          {rulesNext ? "After it connects" : "Change"}
        </button>
      </div>
      {problem ? <p className="px-5 pb-3 text-xs text-destructive">{problem}</p> : null}
      <div className="flex items-center gap-2 rounded-b-xl border-t border-border px-5 py-3">
        <HugeiconsIcon icon={LockIcon} strokeWidth={1.8} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 text-[12px] leading-4 text-muted-foreground">{nextLine(mode, entry.name, keyed, inFolder)}</span>
        <DialogClose render={<Button variant="outline" size="sm" disabled={busy} shortcut="escape" showShortcut />}>Cancel</DialogClose>
        <Button size="sm" loading={busy} shortcut="mod+enter" showShortcut onClick={submit}>
          {keyed ? "Connect" : mode === "each_person" && !inFolder ? "Turn on" : `Continue to ${entry.name}`}
        </Button>
      </div>
    </DialogContent>
  );
}

function WayCard({ checked, onCheck, icon, title, line }: { checked: boolean; onCheck: () => void; icon: React.ReactNode; title: string; line: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onCheck}
      className={cn(
        "flex flex-1 basis-0 flex-col gap-1.5 rounded-[10px] border p-3 text-left outline-none",
        checked ? "border-primary bg-tint" : "border-border bg-background hover:bg-sidebar focus-visible:bg-accent",
      )}
    >
      <span className="flex items-center justify-between">
        <span className={checked ? "text-primary" : "text-foreground"}>{icon}</span>
        <span aria-hidden className={cn("flex size-4 items-center justify-center rounded-full border-[1.5px]", checked ? "border-primary" : "border-border-focus")}>
          {checked ? <span className="size-2 rounded-full bg-primary" /> : null}
        </span>
      </span>
      <span className="text-xs font-medium text-foreground">{title}</span>
      <span className="text-[12px] leading-4 text-muted-foreground">{line}</span>
    </button>
  );
}
