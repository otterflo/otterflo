import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { PRESETS, TEMPLATES, type BrandKit, type Preset } from "@otterflo/design";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { Face } from "@otterflo/ui/components/face";
import { Input } from "@otterflo/ui/components/input";
import { toast } from "@otterflo/ui/components/sonner";
import { Tag } from "@otterflo/ui/components/tag";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { ArrowRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { taskStatusLabels } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { postChatMessage } from "@/features/chats/send";
import { useRunsStore } from "@/features/chats/use-runs";
import { useFilesState } from "@/features/files/files-store";
import { targetFolderId } from "@/features/files/tree-ops";
import { useFileActions } from "@/features/files/use-file-actions";
import { useCanWrite, useTeamsByRoot } from "@/features/files/use-teams";
import { PersonMenu } from "@/features/people/person-menu";
import { errorMessage, tasksApi } from "@/features/tasks/api";
import { initialPickerState, startRunInput } from "@/features/tasks/picker-state";
import { useCreateTask } from "@/features/tasks/queries";
import { TasksIcon } from "@/features/tasks/work-icons";
import { agentDisplayName } from "@/lib/agents";
import { membersQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { workspaceRelativePath } from "@/lib/links";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { childrenOf, getNode, nodeAtPath, pathOf, type TreeState } from "@/lib/tree/tree-state";
import { useOpenItem } from "@/shell/use-open-item";
import { whyAgentsCant } from "../agents-can";
import { nearestKitPath, TOKENS_FILE } from "../brand-kit/kit-folder";
import { useBrandKit } from "../brand-kit/kit-data";
import { KitMark } from "../brand-kit/kit-mark";
import { useWritableTeams } from "../designs/to-team";
import { isKindId, type DesignKindId } from "../kinds/registry";
import { createDesign } from "./api";
import { FillChoice, useFillAgents } from "./fill-choice";
import { KindChoice, KindStarter } from "./kind-choice";
import { designName, designNameProblem, suggestedDesignName } from "./names";
import { PlaceChoice } from "./place-choice";
import { placesForNew, useNewDesignStart } from "./places";
import { fillInstruction, requestStatus, requestTaskInput, requestTitle, suggestedSources, type SourceFile } from "./request";
import { closeNewDesign, NEW_DESIGN_SHORTCUT, openNewDesign, useNewDesign, type NewDesignKind } from "./store";
import { TemplateCard } from "./template-card";

/*
 * The New design window: where the design goes, a template (drawn in the colors of the kit it gets there)
 * and its name. In a team folder it can be tracked as a design request in the team's tasks, with a
 * reviewer, and an agent can fill it from files. Create (⌘↵) makes the design and opens it.
 */

/** The window, and ⌥⌘D for it. */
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
  const start = useNewDesignStart();
  const onDesigns = useRouterState({ select: (router) => /^\/design(\/|$)/.test(workspaceRelativePath(router.location.pathname)) });

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || !matchesShortcut(event, NEW_DESIGN_SHORTCUT)) return;
      // In the folder picked in the tree, where there is a tree.
      const folder = (onDesigns ? null : targetFolderId(state, files.selectedId ?? files.tabs.active)) ?? start;
      if (!folder) return;
      event.preventDefault();
      openNewDesign(folder);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [state, files.selectedId, files.tabs.active, onDesigns, start]);

  const folder = folderId ? getNode(state, folderId) : undefined;
  return (
    <Dialog open={Boolean(folder)} onOpenChange={(open) => !open && closeNewDesign()}>
      {folder ? <NewDesignDialog key={folder.id} openedFor={folder.id} initialKind={kind} /> : null}
    </Dialog>
  );
}

const PRESET_LIST: readonly Preset[] = Object.values(PRESETS);

/** The files in a folder that a design can be filled from: files, not designs. */
function folderFiles(state: TreeState, folderId: string): Array<SourceFile & { updatedAt: string }> {
  return childrenOf(state, folderId)
    .filter((node) => node.kind === "file")
    .map((node) => ({ nodeId: node.id, name: node.name, path: pathOf(state, node.id) ?? node.path, updatedAt: node.updatedAt }));
}

/** The name a new CAD model or PCB suggests. */
const KIND_NAMES: Record<DesignKindId, string> = { cad: "Untitled model", pcb: "Untitled board" };

function NewDesignDialog({ openedFor, initialKind = "ui" }: { openedFor: string; initialKind?: NewDesignKind }) {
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

  // Where it goes. All the rest follows from it: the names that are taken, the kit, the team, and what an agent can do.
  const teams = useWritableTeams();
  const places = useMemo(() => placesForNew(state, openedFor, teams), [state, openedFor, teams]);
  const [pickedPlace, setPickedPlace] = useState(openedFor);
  const [placeOpen, setPlaceOpen] = useState(false);
  const place = places.find(({ id }) => id === pickedPlace) ?? places[0]!;
  const folderId = place.id;
  const folder = getNode(state, folderId)!;
  const folderPath = pathOf(state, folderId) ?? folder.path;
  const team = byRoot.get(folder.rootId) ?? null;
  const writable = canWrite(folder.rootId, folder.id);
  const whyNot = whyAgentsCant(state, folder.rootId);

  // The kit the API gives the design: its project's or team folder's, else the workspace's.
  const read = useBrandKit(nearestKitPath(folderPath, (kitPath) => nodeAtPath(state, `${kitPath}/${TOKENS_FILE}`)?.kind === "file"));
  // The templates keep the last kit's colors until another folder's kit is read.
  const lastKit = useRef<BrandKit | null>(null);
  if (!read.loading) lastKit.current = read.kit;
  const kit = lastKit.current;

  const taken = useMemo(() => new Set(childrenOf(state, folderId).map((node) => node.name.normalize("NFC").toLowerCase())), [state, folderId]);
  const isTaken = (name: string) => taken.has(name.normalize("NFC").toLowerCase());

  // What it makes (contracts/design.md, "Kinds"): a design of artboards, a CAD model or a PCB.
  const [kind, setKind] = useState<NewDesignKind>(initialKind);
  const [templateId, setTemplateId] = useState(TEMPLATES[0]?.id ?? "blank");
  const template = TEMPLATES.find((candidate) => candidate.id === templateId) ?? TEMPLATES[0];
  /** What the person typed. Until then the name is the one suggested for what is picked. */
  const [typed, setTyped] = useState<string | null>(null);
  const name = typed ?? suggestedDesignName(isKindId(kind) ? KIND_NAMES[kind] : templateId, isTaken);
  const [nameError, setNameError] = useState<string | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);

  // Design request: tracked in the team's tasks, with a reviewer.
  const [track, setTrack] = useState(true);
  const tracking = track && team !== null;
  const members = useQuery({ ...membersQuery(workspace.id), staleTime: 60_000 });
  const [reviewerId, setReviewerId] = useState<string>(me.user.id);
  const reviewer = members.data?.find((member) => member.userId === reviewerId) ?? { userId: me.user.id, name: me.user.name, image: me.user.image };

  // The agent that fills it, and from which files.
  const fillAgents = useFillAgents(workspace.id);
  const [agentId, setAgentId] = useState<string | null>(null);
  // An assistant works through a task, so without one the choice falls back to an agent that runs.
  const offered = tracking ? fillAgents.agents : fillAgents.agents.filter((agent) => agent.kind === "runner");
  const agent = offered.find((choice) => choice.id === (agentId ?? fillAgents.defaultId)) ?? offered[0] ?? null;
  const suggest = (id: string) => suggestedSources(pathOf(state, id) ?? "", folderFiles(state, id), files.tabs.active);
  const [sources, setSources] = useState<SourceFile[]>(() => suggest(folderId));
  /** Whether the person said so. Until then an agent fills it when there is a file to fill it from. */
  const [fill, setFill] = useState<boolean | null>(null);
  const filling = !whyNot && agent !== null && (fill ?? sources.length > 0);
  const others = folderFiles(state, folderId).filter((file) => !sources.some((source) => source.nodeId === file.nodeId));

  const [busy, setBusy] = useState(false);
  const status = requestStatus(filling ? { id: agent.id, kind: agent.kind } : null);

  function pickPlace(id: string) {
    setPickedPlace(id);
    setSources(suggest(id));
    setNameError(null);
  }

  function pickTemplate(id: string) {
    setTemplateId(id);
    setNameError(null);
  }

  async function create() {
    if (busy || !template) return;
    const problem = designNameProblem(name, isTaken);
    if (problem) {
      setNameError(problem);
      nameInput.current?.focus();
      return;
    }
    if (!writable) {
      setNameError("You can read this folder, not change it.");
      return;
    }
    const chosen = designName(name);
    setBusy(true);
    let created: Awaited<ReturnType<typeof createDesign>>;
    try {
      created = await createDesign(workspace.id, isKindId(kind) ? { folder: folderPath, name: chosen, kind } : { folder: folderPath, name: chosen, template: template.id });
    } catch (error) {
      setBusy(false);
      if (isApiError(error) && error.status === 409) {
        setNameError(`Something named “${chosen}” is already here.`);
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
    if (tracking) {
      try {
        const task = await createTask.mutateAsync(
          requestTaskInput({
            teamId: team.id,
            designName: chosen,
            designPath: created.path,
            reviewerId: reviewer.userId,
            agent: filling ? { id: agent.id, kind: agent.kind } : null,
            sources: filling ? sources : [],
          }),
        );
        if (filling && agent.kind === "runner" && task.id && fillAgents.context) {
          const input = startRunInput(initialPickerState(fillAgents.context, { agentId: agent.id }), fillAgents.context);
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
    // It opens where the window was opened (shell/open-item.ts): in its editor in Files, beside the
    // chat of the agent filling it, or full width in Designs; the agent shows on the canvas. Files
    // keeps it in a tab, selected.
    actions.show(created.nodeId);
    opener.open({ kind: "design", design: { id: created.nodeId, name: chosen } }, { chat: chatId });
  }

  function onGridKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const cards = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-template]")];
    const across = cards.filter((card) => card.offsetTop === cards[0]!.offsetTop).length;
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : event.key === "ArrowDown" ? across : event.key === "ArrowUp" ? -across : 0;
    if (!step) return;
    event.preventDefault();
    const index = TEMPLATES.findIndex((candidate) => candidate.id === templateId);
    const next = Math.min(TEMPLATES.length - 1, Math.max(0, index + step));
    pickTemplate(TEMPLATES[next]!.id);
    cards[next]?.focus();
  }

  return (
    <DialogContent className="gap-4 sm:max-w-[636px]" initialFocus={nameInput}>
      <DialogHeader>
        <DialogTitle>New design</DialogTitle>
      </DialogHeader>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
        <PlaceChoice places={places} place={place} onPick={pickPlace} open={placeOpen} onOpenChange={setPlaceOpen} />
        {kind === "ui" && !read.loading ? (
          <Tag tone="gray" icon={<KitMark className="size-3" />}>
            {kit ? (kit.name ? `${kit.name} brand kit` : "Brand kit") : "No brand kit yet"}
          </Tag>
        ) : null}
        <span className="flex-1" />
        <KindChoice
          kind={kind}
          onPick={(next) => {
            setKind(next);
            setNameError(null);
          }}
        />
      </div>

      {isKindId(kind) ? (
        <KindStarter kind={kind} />
      ) : (
        <div role="radiogroup" aria-label="Templates" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3" onKeyDown={onGridKeyDown}>
          {TEMPLATES.map((candidate) => (
            <TemplateCard
              key={candidate.id}
              template={candidate}
              presets={PRESET_LIST}
              kit={kit}
              selected={candidate.id === templateId}
              onSelect={() => pickTemplate(candidate.id)}
              onConfirm={() => {
                pickTemplate(candidate.id);
                void create();
              }}
            />
          ))}
        </div>
      )}

      <form
        className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-5 gap-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <label htmlFor="new-design-name" className="text-sm leading-8 text-muted-foreground">
          Name
        </label>
        <div className="flex min-w-0 flex-col gap-1">
          <Input
            ref={nameInput}
            id="new-design-name"
            size="lg"
            value={name}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={Boolean(nameError)}
            aria-describedby={nameError ? "new-design-name-error" : undefined}
            onChange={(event) => {
              setTyped(event.target.value);
              setNameError(null);
            }}
            onFocus={(event) => event.currentTarget.select()}
          />
          {nameError ? (
            <p id="new-design-name-error" role="alert" className="text-xs text-destructive">
              {nameError}
            </p>
          ) : null}
        </div>
        <div className="col-start-2 flex min-w-0 flex-col gap-2">
          {team ? (
            <div className="flex min-h-7 items-center gap-2">
              <Checkbox id="new-design-track" checked={track} onCheckedChange={(checked) => setTrack(Boolean(checked))} />
              <TasksIcon className="size-4 shrink-0" />
              <label htmlFor="new-design-track" className="cursor-default text-sm text-foreground select-none">
                Track as a design request
              </label>
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{team.name} tasks</span>
              {track ? <ReviewerChoice reviewer={reviewer} isMe={reviewer.userId === me.user.id} onPick={setReviewerId} /> : null}
            </div>
          ) : null}
          <FillChoice
            agent={agent}
            agents={offered}
            isLoading={fillAgents.isLoading}
            onAgent={setAgentId}
            filling={filling}
            onFill={setFill}
            sources={sources}
            others={others}
            onSources={setSources}
            whyNot={whyNot?.reason}
            onPickTeam={teams.length > 0 ? () => setPlaceOpen(true) : undefined}
          />
        </div>
      </form>

      <DialogFooter>
        <AlsoIn team={tracking ? team : null} status={taskStatusLabels[status]} title={requestTitle(designName(name) || templateId)} agent={filling ? agent.name : null} />
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
        <Button shortcut="mod+enter" loading={busy} disabled={!writable} onClick={() => void create()}>
          Create
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

/** Where else it shows once it is made: "Also in Tasks: Marketing › Todo › Design social-posts", or the chat of the agent that fills it. */
function AlsoIn({ team, status, title, agent }: { team: Team | null; status: string; title: string; agent: string | null }) {
  if (!team && !agent) return null;
  const parts = team ? [team.name, status, title] : [agent!, "New chat"];
  return (
    <span className="mr-auto flex min-w-0 items-center gap-1.5 text-xs">
      {team ? <TasksIcon className="size-4 shrink-0" /> : <ColorIcon name="chats" size={16} className="shrink-0" />}
      <span className="shrink-0 text-muted-foreground">Also in {team ? "Tasks" : "Chats"}</span>
      {parts.map((part, index) => (
        <span key={index} className={cn("flex items-center gap-1", index === parts.length - 1 ? "min-w-0" : "shrink-0")}>
          {index > 0 ? <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0 text-muted-foreground" /> : null}
          <span className="truncate text-foreground">{part}</span>
        </span>
      ))}
    </span>
  );
}

function ReviewerChoice({ reviewer, isMe, onPick }: { reviewer: { userId: string; name: string; image?: string | null }; isMe: boolean; onPick: (userId: string) => void }) {
  return (
    <PersonMenu
      value={{ type: "user", id: reviewer.userId, name: reviewer.name }}
      noOne={false}
      label="Who approves"
      align="end"
      onPick={(who) => who && onPick(who.id)}
      trigger={
        <ChoiceButton variant="ghost" icon={<Face name={reviewer.name} picture={reviewer.image} size={20} aria-hidden />} aria-label={`Reviewer: ${isMe ? "You" : reviewer.name}`} className="shrink-0">
          {isMe ? "You approve" : `${reviewer.name} approves`}
        </ChoiceButton>
      }
    />
  );
}
