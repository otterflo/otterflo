import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { DialogClose, DialogContent, DialogFooter } from "@otterflo/ui/components/dialog";
import { FieldError } from "@otterflo/ui/components/field";
import { Label } from "@otterflo/ui/components/label";
import { RadioGroup } from "@otterflo/ui/components/radio-group";
import { Switch } from "@otterflo/ui/components/switch";
import { cn } from "@otterflo/ui/lib/utils";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { AccountNameField, chosenName } from "../account-name";
import { appPageQuery, defaultNameQuery } from "../api";
import { keyCopy, keyProblem } from "../api-key";
import type { CatalogEntry, ConnectMode } from "../types";
import { AppWindowHead, Labeled, SecretInput, WayCard } from "../window-parts";
import { firstName, startingRules } from "./marketplace";

/** The request a connect answers: "For Sam's request in Marketing". */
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
  /** Open the account's rules once it connects. */
  rulesNext: boolean;
  /** The name the person gave the account connected now; undefined: the default. */
  name?: string;
}

/** The team folders that are on before the folders load: the request's, then any picked ahead (a team's Plugins). Every folder is added once they load, unless some were picked ahead. */
export function initialFolders(request: ConnectRequest | null | undefined, preset: readonly string[] = []): string[] {
  return [...new Set([...(request?.team ? [request.team.teamId] : []), ...preset])];
}

/** Team folders in the window's order: the requested one first, General next, then by name. */
export function folderOrder(teams: readonly Team[], requestedId: string | null): Team[] {
  return [...teams].sort(
    (a, b) => Number(b.id === requestedId) - Number(a.id === requestedId) || Number(b.isGeneral) - Number(a.isGeneral) || a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
  );
}

/** "You'll sign in on HubSpot next", for each way. */
export function nextLine(mode: ConnectMode, name: string, keyed: boolean, inFolder: boolean): string {
  if (keyed) return mode === "shared" ? "The key goes to Otterflo Cloud only." : inFolder ? "The key is yours alone. The others add their own." : "Each person adds their own key from Plugins.";
  if (mode === "shared") return `You'll sign in on ${name}'s own page. Otterflo never sees the password.`;
  return inFolder ? `You'll sign in on ${name}'s own page, as yourself. The others are asked in Plugins.` : "Each person signs in from Plugins.";
}

/**
 * How an owner or admin connects an app: one shared account, or each person signs in; the team folders that
 * use it (the one somebody asked for says so); its name; and the rules it starts with. Then the sign-in.
 * Members connect their own (../connect-dialog.tsx).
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
  // Every team folder starts on once they load; opened from one team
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
  const rulesId = useId();
  const foldersId = useId();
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
    <DialogContent className="sm:max-w-[520px]">
      <AppWindowHead app={entry} title={`Connect ${entry.name}`}>
        {request ? `For ${firstName(request.by)}'s request${request.team ? ` in ${request.team.name}` : ""}` : null}
      </AppWindowHead>
      <RadioGroup
        aria-label="Who signs in"
        value={mode}
        onValueChange={(next: ConnectMode) => {
          // A name typed for the other way's account doesn't carry over.
          setName(null);
          setMode(next);
        }}
        className="grid gap-2 sm:grid-cols-2"
      >
        <WayCard value="shared" title="One shared account" line="You sign in once. Everyone in the folders below uses it." />
        <WayCard value="each_person" title="Each person signs in" line="Agents work as whoever asked, and see only what they can." />
      </RadioGroup>
      <div className="flex flex-col gap-1.5">
        <p id={foldersId} className="text-sm font-medium">
          Who can use it
        </p>
        <div role="group" aria-labelledby={foldersId} className={cn("flex max-h-[188px] flex-col overflow-y-auto rounded-lg border", missing && on.length === 0 ? "border-destructive" : "border-line-raised")}>
          {folders.map((team) => {
            const id = `folder-${team.id}`;
            return (
              <label key={team.id} htmlFor={id} className="flex h-[37px] shrink-0 items-center gap-2.5 border-b border-line-subtle pr-3 pl-3.5 last:border-b-0">
                <TeamFolderSquare team={team} size={18} />
                <span className="min-w-0 flex-1 truncate text-sm">{team.name}</span>
                {request?.team?.teamId === team.id ? <span className="text-xs text-muted-foreground">Requested</span> : null}
                <Switch
                  id={id}
                  size="sm"
                  checked={on.includes(team.id)}
                  onCheckedChange={(next) => {
                    setOn((previous) => (next ? [...previous, team.id] : previous.filter((teamId) => teamId !== team.id)));
                    setMissing(false);
                  }}
                />
              </label>
            );
          })}
          {teams.isPending ? <span className="px-3.5 text-sm leading-[37px] text-muted-foreground">Loading the team folders</span> : null}
        </div>
        {missing && on.length === 0 ? <FieldError>Turn on at least one team folder.</FieldError> : null}
      </div>
      {naming ? (
        <AccountNameField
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
        <Labeled label={keyCopy(entry.name).label} htmlFor={keyId} error={keyMessage} hint={keyCopy(entry.name).hint}>
          <SecretInput
            id={keyId}
            what="the key"
            value={apiKey}
            aria-invalid={keyMessage ? true : undefined}
            onChange={(event) => {
              setApiKey(event.target.value);
              setKeyMessage(null);
            }}
          />
        </Labeled>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium">What agents can do</p>
        <p className="text-sm text-muted-foreground">{startingRules(page.data?.apis)}</p>
        {naming ? (
          <Label htmlFor={rulesId}>
            <Checkbox id={rulesId} checked={rulesNext} onCheckedChange={setRulesNext} />
            Open its rules when it’s connected
          </Label>
        ) : null}
      </div>
      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
      <DialogFooter>
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">{nextLine(mode, entry.name, keyed, inFolder)}</span>
        <DialogClose render={<Button variant="outline" disabled={busy} shortcut="escape" />}>Cancel</DialogClose>
        <Button loading={busy} shortcut="mod+enter" onClick={submit}>
          {keyed ? "Connect" : mode === "each_person" && !inFolder ? "Turn on" : `Continue to ${entry.name}`}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
