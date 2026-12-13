import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AgentLogo } from "@/lib/agents";
import { useState, type ReactNode } from "react";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { Textarea } from "@otterflo/ui/components/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Copy01Icon, HugeiconsIcon, LockIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { initials, useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { Markdown } from "@/lib/markdown";
import { useStoredState } from "@/lib/local-storage";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { nodeAtPath, type TreeNode } from "@/lib/tree/tree-state";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { useCanWrite } from "@/features/files/use-teams";
import { instructionKeys, instructionLayersQuery, instructionsApi, instructionsInboxQuery, useLayerChange } from "@/features/instructions/api";
import { limitText, teamFilePath } from "@/features/instructions/model";
import { SuggestDialog, type SuggestTarget } from "@/features/instructions/suggest-dialog";
import type { InstructionLayer, InstructionsRequest, StoredScope } from "@/features/instructions/types";
import { canManageWorkspace } from "@/features/settings/permissions";
import { mapKeys, workspaceMapMarkdown, workspaceMapQuery, type MapFolder } from "@/features/workspace-map/api";
import { countLabel } from "@/features/workspace-map/map-lines";
import { MemorySuggestionCard, PartMemory, RawPartMemory, RecentlyRemembered, useGuideMemorySuggestions } from "@/features/memory/guide-parts";
import type { GuidePlace } from "@/features/memory/model";
import { PartSkills, RawSkills } from "@/features/skills/guide-parts";
import { editedLine, guideSuggestions, guideTeams, newTeamNotes, savedTeamNotes, suggestionQuote, suggestionTitle, teamNotesBody } from "./model";

/*
 * The Guide (Paper "Guide to Acme Studio", 3R5Y-0): what Otterflo reads before every task, in the
 * words people wrote it. Suggestions waiting for the person's OK, How we work (the workspace's
 * instructions), each teamspace's notes (its folder's AGENTS.md) and Just for you (the person's
 * own), each edited in place. "For Agents" shows the same text raw, with the workspace map
 * agents get. It replaced the workspace map page (W116), whose address comes here. The rules are
 * contracts/agents-anywhere.md, "Instructions", and contracts/workspace-map.md.
 *
 * Under each part, what Otterflo remembers there and its skills (contracts/memory.md and
 * contracts/skills.md, "UI contract"; Paper 3VE6-0 and 3XP2-0): features/memory and
 * features/skills draw them; Recently remembered sits at the top, below the suggestions.
 */

type GuideView = "guide" | "raw";
const isView = (value: unknown): value is GuideView => value === "guide" || value === "raw";

/** Prose as the Guide shows it: the document's 15/24. */
const PROSE = "text-[15px] leading-6 text-foreground";

/** A part with nothing in it yet: grayed out, so written notes stand out from empty ones. */
const EMPTY = "text-sm text-muted-foreground/60";

/**
 * The Guide, as a tab in Home's workbench beside the chat (features/files/page-tabs.ts): the tab
 * bar above it is the window's top, so it has no drag row of its own.
 */
export function GuidePage() {
  const { workspace } = useActiveWorkspace();
  const [view, setView] = useStoredState<GuideView>("otterflo.guide.view", "guide", isView);
  const layers = useQuery(instructionLayersQuery(workspace.id));
  const teams = useQuery(teamsQuery(workspace.id));
  const map = useQuery(workspaceMapQuery(workspace.id));
  const mine = guideTeams(teams.data ?? []);
  const folders = new Map((map.data?.folder.children ?? []).flatMap((folder) => (folder.team ? [[folder.team.id, folder] as const] : [])));

  return (
    <ShortcutScope className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <div className="@container flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[864px] flex-col gap-11 px-8 pt-12 pb-12">
          <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
            <div className="flex min-w-0 flex-col gap-2">
              <h1 className="text-[36px] leading-11 font-bold tracking-[-0.02em] text-foreground">Guide to {workspace.name}</h1>
              <p className="text-[15px] leading-[22px] text-muted-foreground">Otterflo reads this before every task. Anyone on the team can edit it.</p>
            </div>
            <Tabs value={view} onValueChange={(value) => isView(value) && setView(value)}>
              <TabsList aria-label="Show">
                <TabsTrigger value="guide">For Humans</TabsTrigger>
                <TabsTrigger value="raw">For Agents</TabsTrigger>
              </TabsList>
            </Tabs>
          </header>

          {layers.isError ? (
            <div className="flex items-center gap-3 text-sm text-muted-foreground">
              Can't load the Guide.
              <Button variant="outline" onClick={() => void layers.refetch()}>
                Try again
              </Button>
            </div>
          ) : view === "guide" ? (
            <>
              <Suggestions workspaceId={workspace.id} />
              <RecentlyRemembered workspaceId={workspace.id} />
              <HowWeWork workspaceId={workspace.id} workspaceName={workspace.name} layer={layers.data?.workspace} canEdit={canManageWorkspace(workspace.role)} />
              <Section title="Team Folders" aside="Each team folder's own notes, memories and skills. You see the ones you're in.">
                {teams.isPending ? (
                  <div className="grid grid-cols-1 gap-4 @[720px]:grid-cols-2">
                    <Skeleton className="h-[148px] rounded-xl" />
                    <Skeleton className="h-[148px] rounded-xl" />
                  </div>
                ) : mine.length === 0 ? (
                  <p className={EMPTY}>You aren't in a team folder yet.</p>
                ) : (
                  <div className="grid grid-cols-1 gap-4 @[720px]:grid-cols-2">
                    {mine.map((team) => (
                      <TeamCard key={team.id} workspaceId={workspace.id} workspaceName={workspace.name} team={team} folder={folders.get(team.id)} />
                    ))}
                  </div>
                )}
              </Section>
              <JustForYou workspaceId={workspace.id} workspaceName={workspace.name} layer={layers.data?.personal} />
            </>
          ) : (
            <WhatAgentsRead workspaceId={workspace.id} workspaceName={workspace.name} layers={layers.data ?? null} teams={mine} />
          )}
        </div>
      </div>
    </ShortcutScope>
  );
}

/** A part of the Guide: its heading over a rule, what it is for at the right. */
function Section({ title, aside, icon, children }: { title: string; aside?: ReactNode; icon?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border pb-2.5">
        <h2 className="flex items-center gap-2 text-[20px] leading-7 font-semibold tracking-[-0.01em] text-foreground">
          {title}
          {icon}
        </h2>
        {aside ? <span className="flex items-center gap-2 text-xs text-muted-foreground">{aside}</span> : null}
      </div>
      {children}
    </section>
  );
}

// Suggested by Otterflo -------------------------------------------------------------------------

/**
 * The changes agents and people suggested that wait for this person's OK: Add, or Not now.
 * Instruction requests, and under Ask first the memories Otterflo would have saved
 * (contracts/memory.md, "Suggested by Otterflo"), newest first, up to 3.
 */
function Suggestions({ workspaceId }: { workspaceId: string }) {
  // Only owners and admins answer; for everyone else the list holds none of these.
  const open = useQuery({ ...instructionsInboxQuery(workspaceId, "open"), retry: false, refetchInterval: 60_000 });
  const memories = useGuideMemorySuggestions(workspaceId);
  const waiting = [
    ...guideSuggestions(open.data ?? []).map((item) => ({ kind: "instructions" as const, at: item.createdAt, item })),
    ...memories.map((item) => ({ kind: "memory" as const, at: item.createdAt, item })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  if (waiting.length === 0) return null;
  return (
    <section aria-label="Suggested by Otterflo" className="-mb-3 flex flex-col gap-3">
      {waiting.slice(0, 3).map((entry) =>
        entry.kind === "instructions" ? (
          <SuggestionBanner key={entry.item.id} workspaceId={workspaceId} item={entry.item} />
        ) : (
          <MemorySuggestionCard key={entry.item.id} workspaceId={workspaceId} item={entry.item} />
        ),
      )}
      {waiting.length > 3 ? <p className="px-1 text-xs text-muted-foreground">{waiting.length - 3} more wait in your Inbox.</p> : null}
    </section>
  );
}

/** What Otterflo remembers in a part, then its skills (contracts/skills.md: Skills after memory). */
function PartKnowledge({
  workspaceId,
  workspaceName,
  place,
  canWrite,
  size = "section",
}: {
  workspaceId: string;
  workspaceName: string;
  place: GuidePlace;
  canWrite: boolean;
  size?: "section" | "card";
}) {
  return (
    <div className={cn("flex min-w-0 flex-col", size === "card" ? "border-t border-border pt-1.5" : "gap-0.5 pt-1")}>
      <PartMemory workspaceId={workspaceId} workspaceName={workspaceName} place={place} size={size} />
      <PartSkills workspaceId={workspaceId} workspaceName={workspaceName} place={place} canWrite={canWrite} size={size} />
    </div>
  );
}

function SuggestionBanner({ workspaceId, item }: { workspaceId: string; item: InstructionsRequest }) {
  const queryClient = useQueryClient();
  const settle = () => void queryClient.invalidateQueries({ queryKey: instructionKeys.all(workspaceId) });
  const where = item.scope === "team" ? (item.team?.name ?? "the team folder") : "How we work";
  const add = useMutation({
    mutationFn: () => instructionsApi.approve(workspaceId, item.id),
    onSuccess: () => toast.success(`Added to ${where}`, { description: "Agents read it from their next start." }),
    onError: (error) => toast.error("Couldn't add it", { description: error.message }),
    onSettled: settle,
  });
  const notNow = useMutation({
    mutationFn: () => instructionsApi.deny(workspaceId, item.id),
    onError: (error) => toast.error("Couldn't answer it", { description: error.message }),
    onSettled: settle,
  });
  const busy = add.isPending || notNow.isPending;
  return (
    <div className="flex items-center gap-3.5 rounded-xl bg-tint py-3.5 pr-3.5 pl-4">
      {item.asker.agent ? (
        <AgentLogo agent={{ id: item.asker.agent.id, logo: item.asker.agent.id }} size={24} />
      ) : (
        <Avatar size="sm" aria-label={item.asker.person.name}>
          <AvatarFallback>{initials(item.asker.person.name)}</AvatarFallback>
        </Avatar>
      )}
      <div className="flex min-w-0 grow flex-col gap-0.5">
        <span className="text-sm font-semibold text-foreground">{suggestionTitle(item)}</span>
        <span className="text-sm text-foreground">“{suggestionQuote(item)}”</span>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button loading={add.isPending} disabled={busy} onClick={() => add.mutate()}>
          Add
        </Button>
        <Button variant="ghost" loading={notNow.isPending} disabled={busy} onClick={() => notNow.mutate()}>
          Not now
        </Button>
      </div>
    </div>
  );
}

// Editing in place ------------------------------------------------------------------------------

/** Text edited where it is shown: ⌘↵ saves, Esc puts it back. */
function InlineEditor({
  label,
  initial,
  limit,
  placeholder,
  saving,
  onSave,
  onCancel,
}: {
  label: string;
  initial: string;
  limit: StoredScope | "team";
  placeholder: string;
  saving: boolean;
  onSave: (text: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const count = limitText(limit, draft);
  const save = () => {
    if (!count.over && draft !== initial) onSave(draft);
  };
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border-focus p-2.5">
      <Textarea
        autoFocus
        aria-label={label}
        value={draft}
        placeholder={placeholder}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            save();
          } else if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          }
        }}
        className="max-h-[480px] min-h-[140px] border-none bg-transparent px-1.5 text-[14px] leading-[22px] focus-visible:border-none"
      />
      <div className="flex items-center gap-2 px-1">
        <span className={cn("text-xs tabular-nums", count.over ? "font-medium text-destructive" : "text-muted-foreground")}>{count.text}</span>
        <span className="flex-1" />
        <Button variant="ghost" shortcut="escape" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
        <Button shortcut="mod+enter" loading={saving} disabled={count.over || draft === initial} onClick={save}>
          Save
        </Button>
      </div>
    </div>
  );
}

/** Saves a stored layer (the workspace's, or the person's own) and says how it went. */
function useLayerSave(workspaceId: string, scope: StoredScope, layer: InstructionLayer | undefined, onSaved: () => void) {
  const { save } = useLayerChange(workspaceId, scope);
  return {
    pending: save.isPending,
    save: (content: string) => {
      if (!layer) return;
      save.mutate(
        { content, baseVersion: layer.version },
        {
          onSuccess: () => {
            onSaved();
            toast.success(scope === "personal" ? "Saved what's just for you" : "Saved How we work", { description: "Agents read it from their next start." });
          },
          onError: (error) =>
            toast.error(isApiError(error, "conflict") ? "Someone changed it while you edited" : "Couldn't save it", {
              description: isApiError(error, "conflict") ? "Your text is still here. Copy it, cancel to see theirs, then edit again." : error.message,
            }),
        },
      );
    },
  };
}

// How we work -----------------------------------------------------------------------------------

function HowWeWork({ workspaceId, workspaceName, layer, canEdit }: { workspaceId: string; workspaceName: string; layer: InstructionLayer | undefined; canEdit: boolean }) {
  const [editing, setEditing] = useState(false);
  const [suggesting, setSuggesting] = useState<SuggestTarget | null>(null);
  const { save, pending } = useLayerSave(workspaceId, "workspace", layer, () => setEditing(false));
  const action = !layer || editing ? null : canEdit ? (
    <Button variant="ghost" className="text-link" onClick={() => setEditing(true)}>
      Edit
    </Button>
  ) : (
    <Button variant="ghost" className="text-link" onClick={() => setSuggesting({ scope: "workspace", team: null, content: layer.content, version: layer.version })}>
      Suggest a change
    </Button>
  );
  return (
    <Section
      title="How we work"
      aside={
        <>
          {layer ? editedLine("For everyone", layer.updatedBy, layer.updatedAt) : null}
          {action}
        </>
      }
    >
      {!layer ? (
        <Skeleton className="h-24" />
      ) : editing ? (
        <InlineEditor
          label="How we work"
          initial={layer.content}
          limit="workspace"
          placeholder={"Who you are and who you work for.\nShort sentences, American spelling, no jargon.\nNothing goes out without a person's OK."}
          saving={pending}
          onSave={save}
          onCancel={() => setEditing(false)}
        />
      ) : layer.content.trim() ? (
        <Markdown text={layer.content} className={PROSE} />
      ) : (
        <p className={EMPTY}>
          Nothing yet. Say who you are, who you work for and how you like things done: every agent reads it before every task.
        </p>
      )}
      <PartKnowledge workspaceId={workspaceId} workspaceName={workspaceName} place={{ scope: "workspace" }} canWrite={canEdit} />
      <SuggestDialog workspaceId={workspaceId} target={suggesting} onClose={() => setSuggesting(null)} />
    </Section>
  );
}

// Teamspaces ------------------------------------------------------------------------------------

/** A teamspace's AGENTS.md: the node, its text, and whether the person may change it. */
function useTeamNotes(team: Team) {
  const tree = useTreeState();
  const session = useWorkspaceStorage();
  const canWrite = useCanWrite()(team.rootId);
  const node = nodeAtPath(tree, teamFilePath(team.name));
  const file: TreeNode | undefined = node?.kind === "file" ? node : undefined;
  const text = useQuery({
    queryKey: ["storage", file?.id ?? "", file?.version ?? 0, "text"],
    queryFn: async () => (await session!.storage.getText(file!.id)).text,
    enabled: Boolean(session && file),
    staleTime: Infinity,
  });
  return { file, text, canWrite, loaded: tree.loaded, session };
}

function TeamCard({ workspaceId, workspaceName, team, folder }: { workspaceId: string; workspaceName: string; team: Team; folder: MapFolder | undefined }) {
  const queryClient = useQueryClient();
  const { file, text, canWrite, loaded, session } = useTeamNotes(team);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [suggesting, setSuggesting] = useState<SuggestTarget | null>(null);
  const original = text.data ?? "";
  const body = teamNotesBody(original, team.name);
  const meta = [folder ? countLabel(folder) : null, canWrite ? null : "Read only for you"].filter(Boolean).join(" · ");

  const save = async (draft: string) => {
    if (!session) return;
    setSaving(true);
    try {
      if (file) await session.storage.saveContent(file.id, savedTeamNotes(original, team.name, draft), { baseVersion: file.version ?? 1, mediaType: "text/markdown" });
      else await session.storage.createFile({ parentId: team.rootId, name: "AGENTS.md", body: newTeamNotes(team.name, draft), mediaType: "text/markdown" });
      setEditing(false);
      toast.success(`Saved ${team.name} notes`, { description: "Agents working there read them from their next start." });
      void queryClient.invalidateQueries({ queryKey: mapKeys.map(workspaceId) });
    } catch (error) {
      toast.error(isApiError(error, "conflict") ? "Someone changed them while you edited" : "Couldn't save them", {
        description: isApiError(error, "conflict") ? "Your text is still here. Copy it, cancel to see theirs, then edit again." : error instanceof Error ? error.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  const action = editing ? null : canWrite ? (
    <Button variant="ghost" className="text-link" disabled={Boolean(file) && text.isPending} onClick={() => setEditing(true)}>
      {file ? "Edit" : "Write"}
    </Button>
  ) : (
    <Button
      variant="ghost"
      className="text-link"
      disabled={Boolean(file) && text.isPending}
      onClick={() => setSuggesting({ scope: "team", team: { id: team.id, name: team.name }, content: original, version: file?.version ?? 0 })}
    >
      Suggest a change
    </Button>
  );

  return (
    <article aria-label={team.name} className={cn("flex min-w-0 flex-col gap-3 rounded-xl border p-4.5", editing ? "border-border-focus" : "border-border")}>
      <div className="flex items-center gap-2.5">
        <TeamFolderSquare team={team} size={28} />
        <div className="flex min-w-0 grow flex-col">
          <span className="truncate text-[15px] leading-5 font-semibold text-foreground">{team.name}</span>
          {meta ? <span className="truncate text-xs text-muted-foreground">{meta}</span> : null}
        </div>
        {action}
      </div>
      {editing ? (
        <InlineEditor
          label={`${team.name} notes`}
          initial={body}
          limit="team"
          placeholder={`How ${team.name} likes things done: its voice, who approves what, where drafts go.`}
          saving={saving}
          onSave={(draft) => void save(draft)}
          onCancel={() => setEditing(false)}
        />
      ) : !loaded || (file && text.isPending) ? (
        <Skeleton className="h-16" />
      ) : body ? (
        <Markdown text={body} className="max-h-[264px] overflow-hidden text-[14px] leading-[22px] text-foreground" />
      ) : (
        <p className={EMPTY}>
          {canWrite ? `No notes yet. Agents working in ${team.name} read only How we work and each person's own.` : `No notes yet. Agents working in ${team.name} read only How we work.`}
        </p>
      )}
      <PartKnowledge workspaceId={workspaceId} workspaceName={workspaceName} place={{ scope: "team", teamId: team.id }} canWrite={canWrite} size="card" />
      <SuggestDialog workspaceId={workspaceId} target={suggesting} onClose={() => setSuggesting(null)} />
    </article>
  );
}

// Just for you ----------------------------------------------------------------------------------

function JustForYou({ workspaceId, workspaceName, layer }: { workspaceId: string; workspaceName: string; layer: InstructionLayer | undefined }) {
  const [editing, setEditing] = useState(false);
  const { save, pending } = useLayerSave(workspaceId, "personal", layer, () => setEditing(false));
  return (
    <Section
      title="Just for you"
      icon={<HugeiconsIcon icon={LockIcon} strokeWidth={1.75} aria-label="Private" className="size-4 text-muted-foreground" />}
      aside={
        <>
          Only you and your agents see this
          {layer && !editing ? (
            <Button variant="ghost" className="text-link" onClick={() => setEditing(true)}>
              Edit
            </Button>
          ) : null}
        </>
      }
    >
      {!layer ? (
        <Skeleton className="h-16" />
      ) : editing ? (
        <InlineEditor
          label="Just for you"
          initial={layer.content}
          limit="personal"
          placeholder={"Call me Alex.\nGive me summaries as short bullet points."}
          saving={pending}
          onSave={save}
          onCancel={() => setEditing(false)}
        />
      ) : layer.content.trim() ? (
        <Markdown text={layer.content} className={PROSE} />
      ) : (
        <p className={EMPTY}>Nothing yet. Tell your own agents what to call you and how you like answers.</p>
      )}
      <PartKnowledge workspaceId={workspaceId} workspaceName={workspaceName} place={{ scope: "personal" }} canWrite />
    </Section>
  );
}

// For Agents ------------------------------------------------------------------------------------

/**
 * One part as agents get it: where it comes from, and its text as it is. A part with memory shows
 * its MEMORY.md beside the notes (Paper "Memory · Guide · For Agents", 3WVW-0).
 */
function RawPart({
  title,
  source,
  text,
  loading,
  action,
  memory,
}: {
  title: string;
  source: string;
  text: string | null;
  loading?: boolean;
  action?: ReactNode;
  /** The part's MEMORY.md column (features/memory). */
  memory?: ReactNode;
}) {
  const notes = loading ? (
    <div className="flex flex-col gap-2 p-3.5" aria-busy="true">
      <Skeleton className="h-2.5 w-48" />
      <Skeleton className="h-2.5 w-72" />
    </div>
  ) : text?.trim() ? (
    <pre className="max-h-[420px] overflow-auto px-3.5 py-3 font-mono text-[12px] leading-[18px] whitespace-pre-wrap text-foreground">{text}</pre>
  ) : (
    <p className={cn("px-3.5 py-3", EMPTY)}>Nothing here yet.</p>
  );
  return (
    <section aria-label={title} className="flex min-w-0 flex-col overflow-clip rounded-xl border border-border">
      <header className="flex min-h-10 items-center gap-2 border-b border-border bg-sidebar py-1.5 pr-2 pl-3.5">
        <span className="text-sm font-semibold text-foreground">{title}</span>
        <code className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{source}</code>
        {action}
      </header>
      {memory ? (
        <div className="grid min-w-0 grid-cols-1 @[720px]:grid-cols-2">
          <div className="flex min-w-0 flex-col">
            <span className="px-3.5 pt-2.5 text-xs text-muted-foreground">Notes</span>
            {notes}
          </div>
          <div className="flex min-w-0 flex-col border-t border-border @[720px]:border-t-0 @[720px]:border-l">{memory}</div>
        </div>
      ) : (
        notes
      )}
    </section>
  );
}

function RawTeamPart({ workspaceId, team }: { workspaceId: string; team: Team }) {
  const { file, text, loaded } = useTeamNotes(team);
  return (
    <RawPart
      title={team.name}
      source={teamFilePath(team.name)}
      text={file ? (text.data ?? null) : ""}
      loading={!loaded || (Boolean(file) && text.isPending)}
      memory={<RawPartMemory workspaceId={workspaceId} place={{ scope: "team", teamId: team.id }} />}
    />
  );
}

function WhatAgentsRead({
  workspaceId,
  workspaceName,
  layers,
  teams,
}: {
  workspaceId: string;
  workspaceName: string;
  layers: { workspace: InstructionLayer; personal: InstructionLayer } | null;
  teams: readonly Team[];
}) {
  const map = useQuery({ queryKey: [...mapKeys.map(workspaceId), "markdown"], queryFn: () => workspaceMapMarkdown(workspaceId), staleTime: 15_000 });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(map.data ?? (await workspaceMapMarkdown(workspaceId)));
      toast.success("Copied what agents read about the folders");
    } catch {
      toast.error("Couldn't copy it");
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        The text itself, as every agent gets it before it starts, Otterflo's own and coding agents alike: the notes people wrote, and next to them what Otterflo remembers. A team folder's notes reach agents working in that team folder, at most their first 4,000 characters, and nobody else's agents read what's just for you. Past facts stay out unless an agent asks.
      </p>
      <RawPart
        title="How we work"
        source="Every agent"
        text={layers?.workspace.content ?? null}
        loading={!layers}
        memory={<RawPartMemory workspaceId={workspaceId} place={{ scope: "workspace" }} />}
      />
      {teams.map((team) => (
        <RawTeamPart key={team.id} workspaceId={workspaceId} team={team} />
      ))}
      <RawPart
        title="Just for you"
        source="Your agents only"
        text={layers?.personal.content ?? null}
        loading={!layers}
        memory={<RawPartMemory workspaceId={workspaceId} place={{ scope: "personal" }} />}
      />
      <RawSkills workspaceId={workspaceId} workspaceName={workspaceName} teams={teams} />
      <RawPart
        title={`The folders of ${workspaceName}`}
        source="What's in each folder, for every agent"
        text={map.isError ? "Can't load the folders." : (map.data ?? null)}
        loading={map.isPending}
        action={
          <Tooltip>
            <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Copy what agents read about the folders" onClick={() => void copy()} />}>
              <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.5} />
            </TooltipTrigger>
            <TooltipContent>Copy what agents read about the folders</TooltipContent>
          </Tooltip>
        }
      />
    </div>
  );
}
