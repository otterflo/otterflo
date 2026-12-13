import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { PRESETS, TEMPLATES, type BrandKit, type Preset, type Template } from "@otterflo/design";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { Dialog, DialogContent, DialogTitle } from "@otterflo/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { initials } from "@otterflo/ui/lib/tasks";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import {
  Add01Icon,
  ArrowDown01Icon,
  ArrowRight01Icon,
  Cancel01Icon,
  HugeiconsIcon,
  KanbanIcon,
  Message01Icon,
  Tick02Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { taskStatusLabels } from "@otterflo/ui/lib/tasks";
import { agentDisplayName, AgentLogo, type AgentEntry } from "@/lib/agents";
import { membersQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { useOpenItem } from "@/shell/use-open-item";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { childrenOf, getNode, nodeAtPath, pathOf, type TreeState } from "@/lib/tree/tree-state";
import { chatAgents } from "@/features/chats/picker";
import { postChatMessage } from "@/features/chats/send";
import { useRunsStore } from "@/features/chats/use-runs";
import { FileIcon } from "@/features/files/file-icon";
import { useFilesState } from "@/features/files/files-store";
import { targetFolderId } from "@/features/files/tree-ops";
import { useFileActions } from "@/features/files/use-file-actions";
import { useCanWrite, useTeamsByRoot } from "@/features/files/use-teams";
import { errorMessage, tasksApi } from "@/features/tasks/api";
import { budgetChoices, budgetKey, initialPickerState, pickerAgents, startRunInput, type PickerContext } from "@/features/tasks/picker-state";
import { pickerQueries, useCreateTask } from "@/features/tasks/queries";
import { nearestKitPath, TOKENS_FILE } from "../brand-kit/kit-folder";
import { useBrandKit } from "../brand-kit/kit-data";
import { KitMark } from "../brand-kit/kit-mark";
import { createDesign } from "./api";
import { designName, designNameProblem, suggestedDesignName } from "./names";
import { fillInstruction, folderTrail, requestStatus, requestTaskInput, requestTitle, suggestedSources, type SourceFile } from "./request";
import { closeNewDesign, NEW_DESIGN_SHORTCUT, openNewDesign, useNewDesign, type NewDesignKind } from "./store";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { designKind, isKindId, KIND_IDS, kindBasics, type DesignKindId } from "../kinds/registry";
import { TemplateCard } from "./template-card";

/*
 * The New design dialog (W111): pick a template (drawn in the brand kit's colors), name the
 * design, and optionally track it as a design request in the folder's team Work, with a
 * reviewer, and have an agent fill it from files. Create (⌘↵) makes the design and opens it.
 */

/** Mounted once by the Files side panel: the dialog, and ⌥⌘D for the selected folder. */
export function NewDesignHost() {
  // Several screens keep a host (Home's and Design's side panels, the Designs page): the first one mounted draws the dialog.
  return useFirstHost() ? <NewDesignDialogHost /> : null;
}

const hosts: object[] = [];
const hostListeners = new Set<() => void>();
const notifyHosts = () => hostListeners.forEach((listener) => listener());

function useFirstHost(): boolean {
  const [me] = useState(() => ({}));
  useEffect(() => {
    hosts.push(me);
    notifyHosts();
    return () => {
      hosts.splice(hosts.indexOf(me), 1);
      notifyHosts();
    };
  }, [me]);
  return useSyncExternalStore(
    (listener) => {
      hostListeners.add(listener);
      return () => hostListeners.delete(listener);
    },
    () => hosts[0] === me,
    () => hosts[0] === me,
  );
}

function NewDesignDialogHost() {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const files = useFilesState(workspace.id);
  const { folderId, kind } = useNewDesign();

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || !matchesShortcut(event, NEW_DESIGN_SHORTCUT)) return;
      const folder = targetFolderId(state, files.selectedId ?? files.tabs.active) ?? null;
      if (!folder) return;
      event.preventDefault();
      openNewDesign(folder);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [state, files.selectedId, files.tabs.active]);

  const folder = folderId ? getNode(state, folderId) : undefined;
  return (
    <Dialog open={Boolean(folder)} onOpenChange={(open) => !open && closeNewDesign()}>
      {folder ? <NewDesignDialog key={folder.id} folderId={folder.id} initialKind={kind} /> : null}
    </Dialog>
  );
}

const PRESET_LIST: readonly Preset[] = Object.values(PRESETS);

interface AgentChoice {
  id: string;
  name: string;
  entry: AgentEntry;
  kind: "runner" | "assistant";
}

/** The files in a folder that a design can be filled from: files, not designs. */
function folderFiles(state: TreeState, folderId: string): Array<SourceFile & { updatedAt: string }> {
  return childrenOf(state, folderId)
    .filter((node) => node.kind === "file")
    .map((node) => ({ nodeId: node.id, name: node.name, path: pathOf(state, node.id) ?? node.path, updatedAt: node.updatedAt }));
}

/** A CAD model's or a PCB's files before its package says (the Code view's tabs, once registered). */
const KIND_FILES: Record<DesignKindId, string[]> = { cad: ["model.js", "params.json"], pcb: ["circuit.js", "layout.json"] };
/** The name a new CAD model or PCB suggests. */
const KIND_NAMES: Record<DesignKindId, string> = { cad: "Untitled model", pcb: "Untitled board" };

function NewDesignDialog({ folderId, initialKind = "ui" }: { folderId: string; initialKind?: NewDesignKind }) {
  const { me, workspace } = useActiveWorkspace();
  const state = useTreeState();
  const session = useWorkspaceStorage();
  const files = useFilesState(workspace.id);
  const actions = useFileActions();
  const opener = useOpenItem();
  const queryClient = useQueryClient();
  const runs = useRunsStore();
  const { byRoot } = useTeamsByRoot();
  const canWrite = useCanWrite();
  const createTask = useCreateTask(workspace.id);

  const folder = getNode(state, folderId)!;
  const folderPath = pathOf(state, folderId) ?? folder.path;
  const team = byRoot.get(folder.rootId) ?? null;
  const writable = canWrite(folder.rootId);
  // The kit the API gives the design: its project's or teamspace's, else the workspace's.
  const kit = useBrandKit(nearestKitPath(folderPath, (kitPath) => nodeAtPath(state, `${kitPath}/${TOKENS_FILE}`)?.kind === "file"));

  const taken = useMemo(() => new Set(childrenOf(state, folderId).map((node) => node.name.normalize("NFC").toLowerCase())), [state, folderId]);
  const isTaken = (name: string) => taken.has(name.normalize("NFC").toLowerCase());

  // What it makes (contracts/design.md, "Kinds"): a design of artboards, a CAD model or a PCB.
  const [kind, setKind] = useState<NewDesignKind>(initialKind);
  const templates: readonly Template[] = TEMPLATES;
  const [templateId, setTemplateId] = useState(templates[0]?.id ?? "blank");
  const template = templates.find((candidate) => candidate.id === templateId) ?? templates[0];
  const suggestion = (forKind: NewDesignKind, id: string) => suggestedDesignName(isKindId(forKind) ? KIND_NAMES[forKind] : id, isTaken);
  const [typed, setTyped] = useState(() => suggestion(initialKind, templateId));
  const [nameTouched, setNameTouched] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);

  function pickTemplate(id: string) {
    setTemplateId(id);
    if (!nameTouched) setTyped(suggestion(kind, id));
    setNameError(null);
  }

  function pickKind(next: NewDesignKind) {
    setKind(next);
    if (!nameTouched) setTyped(suggestion(next, templateId));
    setNameError(null);
  }

  // Design request: tracked in the folder's team Work, with a reviewer.
  const [track, setTrack] = useState(Boolean(team));
  const members = useQuery({ ...membersQuery(workspace.id), staleTime: 60_000 });
  const [reviewerId, setReviewerId] = useState<string>(me.user.id);
  const reviewer = members.data?.find((member) => member.userId === reviewerId) ?? { userId: me.user.id, name: me.user.name };

  // The agent that fills it, and from which files.
  const queries = pickerQueries(workspace.id);
  const agentsQuery = useQuery({ ...queries.agents, staleTime: 60_000 });
  const settingsQuery = useQuery({ ...queries.settings, staleTime: 60_000 });
  const providersQuery = useQuery({ ...queries.providers, staleTime: 60_000 });
  const pickerContext = useMemo<PickerContext | null>(() => {
    if (!agentsQuery.data || !settingsQuery.data) return null;
    const { runners, assistants } = pickerAgents(agentsQuery.data, { defaultModel: settingsQuery.data.defaultModel, providers: providersQuery.data });
    return {
      agents: [...runners, ...assistants],
      budgets: budgetChoices(settingsQuery.data.defaultBudget),
      maxRunMode: settingsQuery.data.maxRunMode,
      defaultAgent: settingsQuery.data.defaultAgent,
      defaultBudgetKey: budgetKey(settingsQuery.data.defaultBudget),
    };
  }, [agentsQuery.data, settingsQuery.data, providersQuery.data]);
  const agentChoices = useMemo<AgentChoice[]>(() => {
    if (!pickerContext || !agentsQuery.data) return [];
    const runnable = new Set(chatAgents(agentsQuery.data).map((agent) => agent.id));
    return pickerContext.agents
      .filter((agent) => agent.available)
      .map((agent) => {
        const entry = agentsQuery.data!.find((candidate) => candidate.id === agent.id)!;
        return { id: agent.id, name: agent.name, entry, kind: agent.kind === "mcp" ? "assistant" : "runner" } as AgentChoice;
      })
      .filter((agent) => agent.entry && (agent.kind === "assistant" || runnable.has(agent.id)));
  }, [pickerContext, agentsQuery.data]);
  const [agentId, setAgentId] = useState<string | null>(null);
  const defaultAgentId = pickerContext ? initialPickerState(pickerContext).agentId : null;
  // An assistant works through a task, so without one the choice falls back to an agent that runs.
  const offered = track ? agentChoices : agentChoices.filter((agent) => agent.kind === "runner");
  const agent = offered.find((choice) => choice.id === (agentId ?? defaultAgentId)) ?? offered[0] ?? null;

  const candidates = useMemo(() => folderFiles(state, folderId), [state, folderId]);
  const [sources, setSources] = useState<SourceFile[]>(() => suggestedSources(folderPath, folderFiles(state, folderId), files.tabs.active));
  const [fill, setFill] = useState(sources.length > 0);
  const filling = fill && agent !== null;

  const [busy, setBusy] = useState(false);
  const status = requestStatus(filling ? { id: agent.id, kind: agent.kind } : null);

  async function create() {
    if (busy || !template) return;
    const problem = designNameProblem(typed, isTaken);
    if (problem) {
      setNameError(problem);
      nameInput.current?.focus();
      return;
    }
    if (!writable) {
      setNameError("You can read this folder, not change it.");
      return;
    }
    const name = designName(typed);
    setBusy(true);
    let created: Awaited<ReturnType<typeof createDesign>>;
    try {
      created = await createDesign(workspace.id, isKindId(kind) ? { folder: folderPath, name, kind } : { folder: folderPath, name, template: template.id });
    } catch (error) {
      setBusy(false);
      if (isApiError(error) && error.status === 409) {
        setNameError(`Something named “${name}” is already here.`);
        nameInput.current?.focus();
      } else {
        toast.error("Couldn't make the design", { description: errorMessage(error, "Try again.") });
      }
      return;
    }

    // The tree learns of the new design from the change feed; take it now, its design.json
    // included (the API writes it first), so the design opens as one at once.
    try {
      await session?.sync.refresh();
    } catch {
      // The change feed brings it a moment later.
    }

    let chatId: string | null = null;
    if (track && team) {
      try {
        const task = await createTask.mutateAsync(
          requestTaskInput({
            teamId: team.id,
            designName: name,
            designPath: created.path,
            reviewerId: reviewer.userId,
            agent: filling ? { id: agent.id, kind: agent.kind } : null,
            sources: filling ? sources : [],
          }),
        );
        if (filling && agent.kind === "runner" && task.id && pickerContext) {
          const input = startRunInput(initialPickerState(pickerContext, { agentId: agent.id }), pickerContext);
          if (input) {
            await tasksApi.startRun(workspace.id, task.id, input).catch((error: unknown) => {
              toast.error(`${agent.name} couldn't start`, { description: `The design request ${task.id} is in ${team.name} tasks. ${errorMessage(error, "")}`.trim() });
            });
          }
        }
      } catch (error) {
        toast.error("The design is made, but the design request isn't", { description: errorMessage(error, "Try again from Tasks.") });
      }
    } else if (filling && agent.kind === "runner") {
      try {
        const sent = await postChatMessage(
          { workspaceId: workspace.id, queryClient, store: runs, me: { userId: me.user.id, name: me.user.name }, agentName: agentDisplayName(agent.entry) },
          null,
          {
            content: fillInstruction(created.path, sources),
            attachments: sources.map((source) => ({ nodeId: source.nodeId })),
            agent: { id: agent.id },
          },
        );
        chatId = sent.chatId;
      } catch (error) {
        toast.error(`${agent.name} couldn't start`, { description: errorMessage(error, "Ask from a chat instead.") });
      }
    }

    setBusy(false);
    closeNewDesign();
    // It opens where the dialog was opened (shell/open-item.ts): in its editor in Files, beside the
    // chat of the agent filling it, or full width in Design; the agent shows on the canvas. Files
    // keeps it in a tab, selected.
    actions.show(created.nodeId);
    opener.open({ kind: "design", design: { id: created.nodeId, name } }, { chat: chatId });
  }

  function onGridKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : event.key === "ArrowDown" ? 3 : event.key === "ArrowUp" ? -3 : 0;
    if (!step) return;
    event.preventDefault();
    const index = templates.findIndex((candidate) => candidate.id === templateId);
    const next = templates[Math.min(templates.length - 1, Math.max(0, index + step))];
    if (!next) return;
    pickTemplate(next.id);
    event.currentTarget.querySelector<HTMLElement>(`[data-template="${CSS.escape(next.id)}"]`)?.focus();
  }

  const otherFiles = candidates.filter((file) => !sources.some((source) => source.nodeId === file.nodeId));

  return (
    <DialogContent showCloseButton={false} className="w-[620px] gap-0 p-0 sm:max-w-[620px]" initialFocus={nameInput}>
      <div className="flex items-center gap-2 px-4 pt-3.5 pb-2.5">
        <DialogTitle className="text-[15px] leading-[22px]">New design</DialogTitle>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">in {folderTrail(folderPath)}</span>
        {kind === "ui" ? <KitChip kit={kit.kit} loading={kit.loading} /> : null}
        <KindChoice kind={kind} onPick={pickKind} />
      </div>

      {isKindId(kind) ? (
        <KindStarter kind={kind} />
      ) : (
      <div role="radiogroup" aria-label="Templates" className="flex flex-wrap gap-2.5 px-4" onKeyDown={onGridKeyDown}>
        {templates.map((candidate) => (
          <div key={candidate.id} data-template={candidate.id} className="contents">
            <TemplateCard
              template={candidate}
              presets={PRESET_LIST}
              kit={kit.kit}
              selected={candidate.id === templateId}
              onSelect={() => pickTemplate(candidate.id)}
              onConfirm={() => {
                pickTemplate(candidate.id);
                void create();
              }}
            />
          </div>
        ))}
      </div>
      )}

      <form
        className="flex flex-col gap-2 px-4 py-3.5"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <div className="flex items-center gap-2">
          <label htmlFor="new-design-name" className="w-16 shrink-0 text-xs text-muted-foreground">
            Name
          </label>
          <div
            className={cn(
              "flex h-[30px] min-w-0 flex-1 cursor-text items-center rounded-md border border-input bg-field px-2.5 transition-colors focus-within:border-border-focus",
              nameError && "border-destructive focus-within:border-destructive",
            )}
            onClick={() => nameInput.current?.focus()}
          >
            <input
              ref={nameInput}
              id="new-design-name"
              value={typed}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={Boolean(nameError)}
              aria-describedby={nameError ? "new-design-name-error" : undefined}
              onChange={(event) => {
                setTyped(event.target.value);
                setNameTouched(true);
                setNameError(null);
              }}
              onFocus={(event) => event.currentTarget.select()}
              className="w-full min-w-0 bg-transparent text-sm text-foreground outline-none"
            />
          </div>
        </div>
        {nameError ? (
          <p id="new-design-name-error" role="alert" className="-mt-1 pl-[72px] text-xs text-destructive">
            {nameError}
          </p>
        ) : null}

        {team ? (
          <div className="flex h-7 shrink-0 items-center gap-2">
            <span className="w-16 shrink-0" />
            <Checkbox id="new-design-track" checked={track} onCheckedChange={(checked) => setTrack(Boolean(checked))} />
            <HugeiconsIcon icon={KanbanIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <label htmlFor="new-design-track" className="cursor-pointer text-sm text-foreground select-none">
              Track as a design request
            </label>
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{team.name} tasks</span>
            {track ? <ReviewerPicker reviewer={reviewer} members={members.data ?? []} onPick={setReviewerId} /> : null}
          </div>
        ) : null}

        <div className="flex h-7 shrink-0 items-center gap-2">
          <span className="w-16 shrink-0" />
          <Checkbox
            id="new-design-fill"
            checked={filling}
            disabled={!agent}
            onCheckedChange={(checked) => setFill(Boolean(checked))}
          />
          {agent ? (
            <AgentPicker agent={agent} choices={offered} onPick={setAgentId} />
          ) : (
            <span className="text-sm text-muted-foreground">{agentsQuery.isPending ? "Loading the agents…" : "No agent can fill it here"}</span>
          )}
          {agent ? (
            <label htmlFor="new-design-fill" className="shrink-0 cursor-pointer text-sm text-foreground select-none">
              fills it from
            </label>
          ) : null}
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
            {sources.map((source) => (
              <SourceChip key={source.nodeId} file={source} onRemove={() => setSources((list) => list.filter((item) => item.nodeId !== source.nodeId))} />
            ))}
            <AddSource
              files={otherFiles}
              onAdd={(file) => {
                setSources((list) => [...list, file]);
                setFill(true);
              }}
            />
          </div>
        </div>
      </form>

      <div className="flex items-center gap-2 border-t border-border bg-sidebar py-2.5 pr-3 pl-4">
        {track && team ? (
          <>
            <HugeiconsIcon icon={KanbanIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="shrink-0 text-xs text-muted-foreground">Also in Tasks</span>
            <Trail parts={[team.name, taskStatusLabels[status], requestTitle(designName(typed) || templateId)]} />
          </>
        ) : filling ? (
          <>
            <HugeiconsIcon icon={Message01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="shrink-0 text-xs text-muted-foreground">Also in Chats</span>
            <Trail parts={[agent.name, "New chat"]} />
          </>
        ) : null}
        <span className="flex-1" />
        <Button variant="ghost" onClick={() => closeNewDesign()}>
          Cancel
        </Button>
        <Button shortcut="mod+enter" loading={busy} disabled={!writable} onClick={() => void create()}>
          Create
        </Button>
      </div>
    </DialogContent>
  );
}

/** Design, CAD model or PCB: what the dialog makes, as the kit's 24px segmented tabs. */
export function KindChoice({ kind, onPick }: { kind: NewDesignKind; onPick: (kind: NewDesignKind) => void }) {
  return (
    <Tabs value={kind} onValueChange={(next) => onPick(next as NewDesignKind)} className="shrink-0 gap-0">
      <TabsList size="sm" aria-label="What to make">
        <TabsTrigger value="ui">Design</TabsTrigger>
        {KIND_IDS.map((id) => (
          <TabsTrigger key={id} value={id}>
            {kindBasics(id).label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

/** What a new CAD model or PCB starts as: its mark, and the files it gets. */
export function KindStarter({ kind }: { kind: DesignKindId }) {
  const basics = kindBasics(kind);
  const files = ["design.json", ...(designKind(kind)?.sourceFiles ?? KIND_FILES[kind])];
  return (
    <div className="mx-4 flex items-center gap-4 rounded-xl border border-border p-3">
      <span className="flex size-[104px] shrink-0 items-center justify-center rounded-[10px] border border-border bg-sidebar">
        <HugeiconsIcon icon={basics.icon} strokeWidth={1.25} aria-hidden className="size-10 text-file-design" />
      </span>
      <div className="flex min-w-0 flex-col gap-2">
        <span className="text-sm font-medium text-foreground">{basics.label}</span>
        <ul aria-label="Its files" className="flex flex-wrap gap-1">
          {files.map((file) => (
            <li key={file} className="flex h-5 items-center gap-1 rounded-sm border border-border bg-muted px-1.5">
              <FileIcon name={file} className="size-3 shrink-0" />
              <span className="text-xs text-foreground">{file}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** "Marketing › Todo › Design social-posts". */
function Trail({ parts }: { parts: string[] }) {
  return (
    <span className="flex min-w-0 items-center gap-1 overflow-hidden">
      {parts.map((part, index) => (
        <span key={index} className={cn("flex items-center gap-1", index === parts.length - 1 ? "min-w-0" : "shrink-0")}>
          {index > 0 ? <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0 text-muted-foreground" /> : null}
          <span className="truncate text-xs font-medium text-foreground">{part}</span>
        </span>
      ))}
    </span>
  );
}

/** "Acme brand kit", in green: the kit the design's templates are drawn with. */
function KitChip({ kit, loading }: { kit: BrandKit | null; loading: boolean }) {
  if (loading) return null;
  if (!kit) {
    return (
      <span className="flex h-6 shrink-0 items-center gap-1.5 rounded-full border border-border px-2 text-xs text-muted-foreground">
        <KitMark className="size-3" />
        No brand kit yet
      </span>
    );
  }
  return (
    <span className="flex h-6 shrink-0 items-center gap-[5px] rounded-full border border-success/30 bg-success/10 px-2 text-xs font-medium text-success">
      <KitMark className="size-3" />
      {kit.name ? `${kit.name} brand kit` : "Brand kit"}
    </span>
  );
}

function ReviewerPicker({
  reviewer,
  members,
  onPick,
}: {
  reviewer: { userId: string; name: string };
  members: ReadonlyArray<{ userId: string; name: string; email: string }>;
  onPick: (userId: string) => void;
}) {
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  className="flex h-6 shrink-0 items-center gap-[5px] rounded-sm px-1 text-xs text-muted-foreground outline-none hover:bg-accent focus-visible:bg-accent aria-expanded:bg-accent"
                />
              }
            />
          }
        >
          Reviewer
          <PersonDot name={reviewer.name} />
        </TooltipTrigger>
        <TooltipContent>{reviewer.name} approves it</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Who approves</DropdownMenuLabel>
          {members.map((member) => (
            <DropdownMenuItem key={member.userId} onClick={() => onPick(member.userId)}>
              <PersonDot name={member.name} />
              <span className="min-w-0 flex-1 truncate">{member.name}</span>
              {member.userId === reviewer.userId ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-4" /> : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A person's initials on an 18px tint circle. */
function PersonDot({ name }: { name: string }) {
  return (
    <span aria-hidden className="flex size-[18px] shrink-0 items-center justify-center rounded-full bg-tint text-[8px] leading-2.5 font-bold text-tint-foreground">
      {initials(name)}
    </span>
  );
}

function AgentPicker({ agent, choices, onPick }: { agent: AgentChoice; choices: readonly AgentChoice[]; onPick: (id: string) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            className="flex h-6 shrink-0 items-center gap-1.5 rounded-sm px-1 text-sm text-foreground outline-none hover:bg-accent focus-visible:bg-accent aria-expanded:bg-accent"
          />
        }
      >
        <AgentLogo agent={agent.entry} size={16} />
        {agent.name}
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden className="size-3 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        {choices.map((choice) => (
          <DropdownMenuItem key={choice.id} onClick={() => onPick(choice.id)}>
            <AgentLogo agent={choice.entry} size={16} />
            <span className="min-w-0 flex-1 truncate">{choice.name}</span>
            {choice.id === agent.id ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-4" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SourceChip({ file, onRemove }: { file: SourceFile; onRemove: () => void }) {
  return (
    <span className="group/source flex h-5 min-w-0 shrink items-center gap-1 rounded-sm border border-border bg-muted pr-0.5 pl-1.5">
      <FileIcon name={file.name} className="size-3 shrink-0 text-foreground" strokeWidth={2} />
      <span className="truncate text-xs text-foreground">{file.name}</span>
      <button
        type="button"
        aria-label={`Don't fill from ${file.name}`}
        onClick={onRemove}
        className="flex size-4 shrink-0 items-center justify-center rounded-[4px] text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent"
      >
        <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} aria-hidden className="size-2.5" />
      </button>
    </span>
  );
}

function AddSource({ files, onAdd }: { files: ReadonlyArray<SourceFile>; onAdd: (file: SourceFile) => void }) {
  if (files.length === 0) return null;
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger render={<DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Fill from another file" className="size-5" />} />}>
          <HugeiconsIcon icon={Add01Icon} strokeWidth={2} className="size-3" />
        </TooltipTrigger>
        <TooltipContent>Fill from another file</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="start" className="max-h-64 w-60">
        {files.map((file) => (
          <DropdownMenuItem key={file.nodeId} onClick={() => onAdd({ nodeId: file.nodeId, name: file.name, path: file.path })}>
            <FileIcon name={file.name} />
            <span className="min-w-0 flex-1 truncate">{file.name}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
