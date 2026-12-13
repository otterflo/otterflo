import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { Clock01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at } from "@/lib/links";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { canManageWorkspace } from "@/features/settings/permissions";
import { Segmented } from "@/features/settings/segmented";
import { SettingsCard, SettingsPage, SettingsRow, SettingsSection } from "@/features/settings/settings-page";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { memoryPartsQuery, memorySettingsQuery, memorySuggestionsQuery, useMemoryMutation } from "./api";
import { forgetAllText, partTarget } from "./model";
import { pendingSuggestions, teamMemoryLine } from "./rows";
import type { MemoryMode, MemoryPart, MemorySettingsPatch } from "./types";

/*
 * Settings › Memory (contracts/memory.md, "Settings › Memory"; Paper 3X2S-0 and 3X8X-0): the
 * workspace's Memory and learning switches (owners and admins), how each teamspace takes what
 * Otterflo learns (Save it, the default, or Ask first), each person's own "Learn about me", and
 * Forget everything: the one destructive action, so it always confirms.
 */

const MODES: readonly { value: MemoryMode; label: string }[] = [
  { value: "auto", label: "Save it" },
  { value: "ask", label: "Ask first" },
];

export function MemorySettingsPage() {
  const { workspace } = useActiveWorkspace();
  const admin = canManageWorkspace(workspace.role);
  const settings = useQuery({ ...memorySettingsQuery(workspace.id), retry: false });
  const parts = useQuery({ ...memoryPartsQuery(workspace.id), retry: false });
  const suggestions = useQuery({ ...memorySuggestionsQuery(workspace.id), retry: false });
  const teams = useQuery(teamsQuery(workspace.id));
  const patch = useMemoryMutation(workspace.id, (client, input: MemorySettingsPatch) => client.patchSettings(workspace.id, input));
  const change = (input: MemorySettingsPatch, done?: string) =>
    patch.mutate(input, {
      onSuccess: () => (done ? toast.success(done) : undefined),
      onError: (error) => toast.error("Couldn't save it", { description: error.message }),
    });

  const data = settings.data;
  const enabled = data?.enabled ?? true;
  const waiting = pendingSuggestions(suggestions.data);
  const memberTeams = (teams.data ?? []).slice().sort((a, b) => Number(b.isGeneral) - Number(a.isGeneral) || a.name.localeCompare(b.name));
  const teamRows = data ? memberTeams.filter((team) => admin || data.teams.some((row) => row.teamId === team.id)) : [];

  return (
    <SettingsPage title="Memory" description="Otterflo saves memories automatically. You can always undo or edit them on the Guide, and each one lives in a MEMORY.md file.">
      {settings.isError ? (
        <p className="text-sm text-muted-foreground">
          Can't load the memory settings.{" "}
          <Button variant="link" className="h-auto px-0" onClick={() => void settings.refetch()}>
            Try again
          </Button>
        </p>
      ) : !data ? (
        <Skeleton className="h-40 rounded-xl" />
      ) : (
        <>
          <SettingsSection title="Learning">
            <SettingsCard>
              <SettingsRow label="Memory" description="Agents remember facts from your work and use them in later tasks." controlWidth="auto">
                <Switch aria-label="Memory" checked={enabled} disabled={!admin || patch.isPending} onCheckedChange={(next) => change({ enabled: next }, next ? "Memory is on" : "Memory is off")} />
              </SettingsRow>
              <SettingsRow label="Learn from chats and tasks" description="Otterflo reads chats and tasks after they go quiet and saves what's worth remembering." controlWidth="auto">
                {data.model ? (
                  <Switch aria-label="Learn from chats and tasks" checked={data.learn} disabled={!admin || !enabled || patch.isPending} onCheckedChange={(next) => change({ learn: next })} />
                ) : (
                  <span className="text-xs text-muted-foreground">
                    Learning needs a model. Add one in{" "}
                    <Link {...at.settings("models")} className="font-medium text-link hover:underline">
                      Settings › Models
                    </Link>
                    .
                  </span>
                )}
              </SettingsRow>
              <SettingsRow label="Learn about me" description="Save what I tell agents about how I like to work." controlWidth="auto">
                <Switch
                  aria-label="Learn about me"
                  checked={data.me.learnAboutMe}
                  disabled={!enabled || patch.isPending}
                  onCheckedChange={(next) => change({ me: { learnAboutMe: next } })}
                />
              </SettingsRow>
            </SettingsCard>
          </SettingsSection>

          <SettingsSection title="When Otterflo learns something" aside={admin ? "Owners and admins choose, per team folder" : "Owners and admins choose"}>
            <SettingsCard>
              <ModeRow
                mark={<WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={20} />}
                name={`How we work · ${workspace.name}`}
                line={teamMemoryLine(countOf(parts.data?.parts, (part) => part.scope === "workspace"), waiting.filter((item) => item.scope === "workspace").length)}
                mode={data.workspaceMode}
                disabled={!admin || !enabled || patch.isPending}
                onChange={(mode) => change({ workspaceMode: mode }, modeToast(workspace.name, mode))}
              />
              {teamRows.map((team) => (
                <ModeRow
                  key={team.id}
                  mark={<TeamFolderSquare team={team} size={20} />}
                  name={team.name}
                  line={teamMemoryLine(
                    countOf(parts.data?.parts, (part) => (part.scope === "team" || part.scope === "project") && part.team?.id === team.id),
                    waiting.filter((item) => item.team?.id === team.id).length,
                  )}
                  mode={data.teams.find((row) => row.teamId === team.id)?.mode ?? "auto"}
                  disabled={!admin || !enabled || patch.isPending}
                  onChange={(mode) => change({ teams: [{ teamId: team.id, mode }] }, modeToast(team.name, mode))}
                />
              ))}
            </SettingsCard>
            <p className="px-1 text-xs text-muted-foreground">
              New facts save right away and show in the Guide's Recently remembered, where anyone who can edit them can undo or edit them. Ask first holds them in the Guide and the
              Inbox for an Add or Not now. A team folder's projects follow it, and what Otterflo learns about each person always saves.
            </p>
          </SettingsSection>

          <ForgetEverything workspaceName={workspace.name} admin={admin} parts={parts.data?.parts} teams={memberTeams} />
        </>
      )}
    </SettingsPage>
  );
}

function countOf(parts: readonly MemoryPart[] | undefined, match: (part: MemoryPart) => boolean): number {
  return (parts ?? []).filter(match).reduce((sum, part) => sum + part.facts.length, 0);
}

function modeToast(name: string, mode: MemoryMode): string {
  return mode === "ask" ? `${name} asks first now` : `${name} saves what Otterflo learns`;
}

function ModeRow({ mark, name, line, mode, disabled, onChange }: { mark: ReactNode; name: string; line: string; mode: MemoryMode; disabled: boolean; onChange: (mode: MemoryMode) => void }) {
  return (
    <SettingsRow label={name} description={line} icon={mark} controlWidth="auto">
      <Segmented label={`When Otterflo learns something for ${name}`} value={mode} options={MODES} disabled={disabled} onChange={onChange} />
    </SettingsRow>
  );
}

// Forget everything ------------------------------------------------------------------------------

interface ForgetPick {
  key: string;
  where: string;
  part: MemoryPart | null;
  target: ReturnType<typeof partTarget>;
}

/** The teamspaces and their projects, as Forget everything's picker lists them. */
function teamChoices(parts: readonly MemoryPart[] | undefined, teams: readonly Team[]): ForgetPick[] {
  return teams.flatMap((team) => {
    const own = (parts ?? []).find((part) => part.scope === "team" && part.team?.id === team.id) ?? null;
    const projects = (parts ?? []).filter((part) => part.scope === "project" && part.team?.id === team.id);
    return [
      { key: `team:${team.id}`, where: team.name, part: own, target: { scope: "team" as const, teamId: team.id } },
      ...projects.map((part) => ({ key: `project:${part.project?.id}`, where: `${team.name} · ${part.project?.name ?? "A project"}`, part, target: partTarget(part) })),
    ];
  });
}

function ForgetEverything({ workspaceName, admin, parts, teams }: { workspaceName: string; admin: boolean; parts: readonly MemoryPart[] | undefined; teams: readonly Team[] }) {
  const choices = teamChoices(parts, teams);
  const [picked, setPicked] = useState<string | null>(null);
  const [asking, setAsking] = useState<ForgetPick | null>(null);
  const chosen = choices.find((choice) => choice.key === picked) ?? choices[0] ?? null;
  const personal = (parts ?? []).find((part) => part.scope === "personal") ?? null;
  const everyone = (parts ?? []).find((part) => part.scope === "workspace") ?? null;
  const has = (part: MemoryPart | null) => Boolean(part && part.facts.length + part.pastCount > 0);

  return (
    <SettingsSection title="Forget everything">
      <SettingsCard>
        {admin && choices.length > 0 ? (
          <SettingsRow label="Forget everything in a team folder" description="Clears its MEMORY.md, Past included. Its notes in AGENTS.md stay." controlWidth="auto">
            <div className="flex items-center gap-2">
              <Select value={chosen?.key ?? null} onValueChange={(key) => setPicked(String(key))} items={Object.fromEntries(choices.map((choice) => [choice.key, choice.where]))}>
                <SelectTrigger aria-label="Which team folder or project" className="w-52">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {choices.map((choice) => (
                    <SelectItem key={choice.key} value={choice.key}>
                      {choice.where}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button variant="destructive" disabled={!chosen || !has(chosen.part)} onClick={() => chosen && setAsking(chosen)}>
                Forget…
              </Button>
            </div>
          </SettingsRow>
        ) : null}
        <SettingsRow label="Forget everything about you" description="Clears /Private/MEMORY.md. Only your own agents used it." controlWidth="auto">
          <Button variant="destructive" disabled={!has(personal)} onClick={() => setAsking({ key: "personal", where: "you", part: personal, target: { scope: "personal" } })}>
            Forget…
          </Button>
        </SettingsRow>
        {admin ? (
          <SettingsRow label={`Forget everything in ${workspaceName}`} description="Clears /MEMORY.md, what Otterflo remembers for everyone. Team folders' memories and people's own stay." controlWidth="auto">
            <Button variant="destructive" disabled={!has(everyone)} onClick={() => setAsking({ key: "workspace", where: workspaceName, part: everyone, target: { scope: "workspace" } })}>
              Forget…
            </Button>
          </SettingsRow>
        ) : null}
      </SettingsCard>
      <ForgetDialog pick={asking} onClose={() => setAsking(null)} />
    </SettingsSection>
  );
}

/** The confirmation (Paper 3X8X-0): what goes, how many, and that the file's history keeps it. */
function ForgetDialog({ pick, onClose }: { pick: ForgetPick | null; onClose: () => void }) {
  const { workspace } = useActiveWorkspace();
  const forget = useMemoryMutation(workspace.id, (client, input: ForgetPick) =>
    client.forgetAll(workspace.id, { ...input.target, count: (input.part?.facts.length ?? 0) + (input.part?.pastCount ?? 0) }),
  );
  const part = pick?.part ?? null;
  const current = part?.facts.length ?? 0;
  const past = part?.pastCount ?? 0;
  const words = forgetAllText(pick?.where ?? "", current, past);
  const confirm = () => {
    if (!pick) return;
    forget.mutate(pick, {
      onSuccess: (result) => {
        onClose();
        toast.success(`Forgot everything for ${pick.where}`, { description: `${result.forgotten} gone. The file's history still has them.` });
      },
      onError: (error) =>
        toast.error(isApiError(error, "conflict") ? "Something changed since you looked" : "Couldn't forget them", {
          description: isApiError(error, "conflict") ? "Look again, then forget." : error.message,
        }),
    });
  };
  return (
    <AlertDialog open={pick !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{words.title}</AlertDialogTitle>
          <AlertDialogDescription>{words.body}</AlertDialogDescription>
        </AlertDialogHeader>
        {part && current + past > 0 ? (
          <div className="flex max-h-40 flex-col gap-1.5 overflow-auto rounded-md bg-muted px-3 py-2.5 text-sm">
            {part.facts.slice(0, 4).map((memory) => (
              <span key={memory.id} className="text-foreground">
                {memory.text}
              </span>
            ))}
            {current > 4 ? <span className="text-muted-foreground">and {current - 4} more</span> : null}
            {part.past[0] ? <span className="text-muted-foreground">Past: {part.past[0].text}</span> : null}
          </div>
        ) : null}
        {part ? (
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-hidden className="mt-px size-3.5 shrink-0" />
            {part.path.replace(/^\//, "")} keeps its version history, so it can be brought back.
          </p>
        ) : null}
        <AlertDialogFooter>
          <Button variant="outline" disabled={forget.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" loading={forget.isPending} onClick={confirm}>
            {words.action}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

