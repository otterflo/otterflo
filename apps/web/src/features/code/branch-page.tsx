import { useMemo, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useNavigate, useParams } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { HeaderButton } from "@otterflo/ui/components/page-header";
import { PageTitle } from "@otterflo/ui/components/page-title";
import { toast } from "@otterflo/ui/components/sonner";
import { BubbleChatIcon, CodeIcon, GitBranchIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { DiffFile, LoadContext } from "@/features/diff";
import { chatQuery, membersQuery } from "@/features/chats/api";
import { useChatBeside } from "@/features/chats/beside/use-chat-beside";
import { useNow } from "@/features/chats/use-now";
import { applyBranchUpdated, chatBranchesQuery, mountsQuery, taskBranchesQuery, useOpenChatPullRequest } from "@/features/github/api";
import { changeSetQuery } from "@/features/github/changes/api";
import { contextLoader, fileLoader } from "@/features/github/changes/loaders";
import type { ChangeSet, Conversation } from "@/features/github/changes/types";
import { branchUrl, openedText } from "@/features/github/format";
import { errorText } from "@/features/github/pull/api";
import type { GithubBranchUpdated } from "@/features/github/types";
import { repoLink } from "@/features/github/repo-place";
import { menuIcon } from "@/features/icons/drawings";
import { canManageWorkspace } from "@/features/settings/permissions";
import { taskQuery } from "@/features/tasks/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at, idFromSlug, urlIn } from "@/lib/links";
import { useMeEvent } from "@/lib/live/me-events";
import { useView } from "@/lib/theme/view";
import { useOpenItem } from "@/shell/use-open-item";
import { changeFrom, changeTab, type ChangeTab } from "./address";
import { AskTask, type AskedTask } from "./ask-task";
import { branchView, chatBranchFacts, leadsTo, taskBranchFacts, type BranchFacts, type BranchView } from "./branch-view";
import { BranchChecks } from "./change-checks";
import { ChangeColumn, ChangeLines, FileRowsLoading, FilesFailed } from "./change-document";
import { BranchTag, ChangeFacts, HeadLines, WorkLine, type AtWork } from "./change-head";
import { Gone, Loading, Top } from "./change-page";
import type { ChangePart } from "./change-parts";
import { CameFromLine } from "./change-talk";
import { byWords } from "./change-view";
import { FileRows } from "./file-rows";
import type { LinkTo } from "./link-words";
import { listedChange, type CodeChange } from "./list";
import { CopyLinkItem, GithubItem, itemIcon } from "./menu-items";
import { ChangePointing, type ChangeThing } from "./pointing";
import { useTeamRoot } from "./repos";
import { useBranchReads } from "./review-reads";
import { useRememberChange } from "./start";
import { readChangesNow, useChanges, useLiveChanges } from "./use-changes";
import { useWorkingOn, workWords, type CameFrom } from "./working-on";

/** Work of a chat or a task on its branch, as it was read. */
export interface ReadBranch {
  mount: { id: string; /** `acme/api`. */ repo: string; /** The repository's name in Files. */ name: string };
  from: CameFrom;
  conversation: Conversation;
  /** What the list says about it. Null while there is nothing on the branch, or when the list wasn't read. */
  listed: CodeChange | null;
  facts: BranchFacts;
  title: string;
}

/**
 * A change that has no pull request yet: `/repos/acme-api-4f0e…/changes/ENG-12`. It says what a pull
 * request's page says, as far as there is something to say, and leads on to that page once there is one.
 */
export function BranchPage() {
  return <WithBranch>{(read) => <Shown {...read} />}</WithBranch>;
}

/** Reads the branch an address names, for its page and its review page. */
export function WithBranch({ children }: { children: (read: ReadBranch) => ReactNode }) {
  const { repo, conversation, pullTab } = useParams({ strict: false }) as { repo?: string; conversation?: string; pullTab?: string };
  const mountId = idFromSlug(repo);
  const from = changeFrom(conversation);
  if (!mountId || !from) return <Gone />;
  return (
    <OneBranch key={`${mountId}:${from.taskId ?? from.chatId}`} mountId={mountId} from={from} tab={changeTab(pullTab) ?? "conversation"}>
      {children}
    </OneBranch>
  );
}

function OneBranch({ mountId, from, tab, children }: { mountId: string; from: CameFrom; tab: ChangeTab; children: (read: ReadBranch) => ReactNode }) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const { chatId, taskId } = from;
  const mount = useQuery(mountsQuery(workspace.id)).data?.find((each) => each.id === mountId);
  const ofChat = useQuery({ ...chatBranchesQuery(chatId ?? ""), enabled: chatId !== null });
  const ofTask = useQuery({ ...taskBranchesQuery(workspace.id, taskId ?? ""), enabled: taskId !== null });
  const read = taskId ? ofTask : ofChat;
  const open = useChanges(workspace.id, "open", { mountId });
  useLiveChanges(workspace.id);
  useMeEvent<GithubBranchUpdated>("github.branch.updated", (event) => {
    if (event.mountId === mountId) applyBranchUpdated(queryClient, event);
  });

  const isThis = (change: CodeChange) => change.number === null && change.mountId === mountId && (taskId ? change.taskId === taskId : change.chatId === chatId);
  const listed = open.rows.find(isThis) ?? (open.query.isSuccess ? null : listedChange(queryClient, workspace.id, isThis));
  const facts = useMemo(() => {
    const task = ofTask.data?.find((branch) => branch.mountId === mountId);
    const chat = ofChat.data?.find((branch) => branch.mountId === mountId);
    return task ? taskBranchFacts(task) : chat ? chatBranchFacts(chat) : null;
  }, [ofTask.data, ofChat.data, mountId]);
  const conversation = useMemo<Conversation>(() => (taskId ? { kind: "task", taskId, workspaceId: workspace.id } : { kind: "chat", chatId: chatId! }), [taskId, chatId, workspace.id]);

  // After a merge the list says whether there is new work: until it was read nobody knows where this leads.
  const settled = facts?.pull && facts.pull.state !== "open" ? !open.query.isPending : true;
  if (read.isPending || !settled) {
    return (
      <>
        <Top title={listed?.title ?? null} />
        <Loading listed={listed} />
      </>
    );
  }
  if (read.isError && !(isApiError(read.error) && [403, 404].includes(read.error.status))) {
    return (
      <>
        <Top title={listed?.title ?? "Code"} />
        <EmptyState
          icon={<ColorIcon name={menuIcon("code")} size={72} />}
          title="This change didn't load"
          note={errorText(read.error)}
          action={
            <Button variant="outline" onClick={() => void read.refetch()}>
              Try again
            </Button>
          }
        />
      </>
    );
  }
  if (!facts) return <Gone />;
  const named = { id: mountId, repo: mount?.name ?? listed?.name ?? null };
  const pull = leadsTo(facts.pull, listed !== null);
  // To the same place in it: a file, one turn's lines.
  if (pull !== null) return <Navigate {...at.pull(named, pull, tab)} search={true as never} replace />;
  const repo = mount?.repo ?? listed?.repo ?? "";
  return children({
    mount: { id: mountId, repo, name: mount?.name ?? listed?.name ?? repo.split("/").at(-1)! },
    from,
    conversation,
    listed,
    facts,
    title: listed?.title ?? facts.branch,
  });
}

/** What a branch's page and its review page both need: who is at work, who gets what somebody asks for, and how to read more of its files. */
export function useBranch({ mount, from, conversation, listed, title }: ReadBranch, set: ChangeSet | undefined) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const { run, stop } = useWorkingOn(from);
  const agent = listed?.by.agent ?? null;
  const task: AskedTask | null = from.taskId && agent ? { workspaceId: workspace.id, taskId: from.taskId, agent } : null;
  const folderId = useTeamRoot(useQuery(mountsQuery(workspace.id)).data?.find(({ id }) => id === mount.id));
  const thing: ChangeThing = { about: listed ? { kind: "branch", id: listed.id } : null, title, chatId: from.chatId, byAgent: agent !== null, folderId };
  const here = task ? (part: ChangePart, done: () => void): ReactNode => <AskTask key={JSON.stringify(part)} task={task} part={part} working={run !== null} onDone={done} autoFocus /> : undefined;
  const loadContext = useMemo(() => (set ? contextLoader(queryClient, workspace.id, set) : undefined), [queryClient, workspace.id, set]);
  const loadFile = useMemo(() => (set ? fileLoader(conversation, set, { scope: "branch" }) : undefined), [conversation, set]);
  const link = useMemo(() => ({ id: mount.id, repo: mount.name }), [mount.id, mount.name]);
  return { run, stop, task, thing, here, loadContext, loadFile, link };
}

function Shown(read: ReadBranch) {
  const { mount, from, conversation, listed, facts, title } = read;
  const { chatId, taskId } = from;
  const { workspace, me } = useActiveWorkspace();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const opener = useOpenItem();
  const beside = useChatBeside();
  const detailed = useView() === "detailed";
  const minute = useNow(60_000);
  const now = useMemo(() => new Date(minute), [minute]);
  const { whole: files } = useBranchReads(conversation, mount.id, { scope: "all", turn: null, commit: null });
  const { run, stop, task, thing, here, loadContext, loadFile, link } = useBranch(read, files.data);
  useRememberChange(workspace.id, { mountId: mount.id, number: null, chatId, taskId });

  const chat = useQuery({ ...chatQuery(chatId ?? ""), enabled: chatId !== null }).data;
  const ofTask = useQuery({ ...taskQuery(workspace.id, taskId ?? ""), enabled: taskId !== null }).data;
  const mine = chat?.createdBy === me.user.id;
  const people = useQuery({ ...membersQuery(workspace.id), enabled: chat !== undefined && !mine }).data;
  const mayOpen = mine || canManageWorkspace(workspace.role);
  const view = branchView(facts, { ofTask: taskId !== null, working: run?.agentName ?? null, mayOpen, person: people?.find(({ userId }) => userId === chat?.createdBy)?.name });

  const openPull = useOpenChatPullRequest(chatId ?? "");
  const onOpenPull = () =>
    openPull.mutate(mount.id, {
      onSuccess: (result) => {
        toast.success(openedText(result));
        readChangesNow(queryClient, workspace.id);
        void navigate({ ...at.pull(link, result.number), replace: true });
      },
      // It says what to do: "Push otterflo/chat-… first: it isn't on GitHub yet."
      onError: (error) => toast.error("Couldn't open the pull request", { description: errorText(error) }),
    });

  const openTask = () => opener.open({ kind: "task", id: taskId!, title: ofTask?.title ?? null });
  const showChat = () => beside.show(chatId!, { focus: true });
  const atWork: AtWork | null = run
    ? {
        runId: run.id,
        agent: run.agentName,
        words: workWords(run, me.user.id),
        helpers: run.agents?.going ?? 0,
        onStop: run.canStop ? stop : undefined,
        stopping: run.stopping,
        onAnswer: taskId ? openTask : showChat,
      }
    : null;
  const origin = taskId ? { taskId } : { chatId: chatId! };
  const reviewLink: LinkTo = <Link {...at.branch(link, origin, "files")} />;

  return (
    <ChangePointing thing={thing} here={here}>
      <Top
        title={title}
        actions={
          <BranchMenu
            address={() => urlIn(workspace.slug, at.branch(link, origin))}
            reviewLink={reviewLink}
            filesLink={facts.pushedAt ? repoLink(mount, { branch: facts.branch }) : undefined}
            github={facts.pushedAt && mount.repo ? branchUrl(mount.repo, facts.branch) : null}
            from={taskId ? { label: `Open ${taskId}`, onOpen: openTask } : beside.chat !== chatId ? { label: "Show its chat", onOpen: showChat } : null}
          />
        }
      />
      <BranchDocument
        id={listed?.id ?? `${mount.id}:${facts.branch}`}
        title={title}
        repo={mount.repo}
        name={mount.name}
        by={listed ? byWords(listed.by, me.user.id) : null}
        at={listed?.at ?? facts.pushedAt}
        now={now}
        facts={facts}
        view={view}
        onOpenPull={onOpenPull}
        opening={openPull.isPending}
        atWork={atWork}
        detailed={detailed}
        files={{ data: files.data, error: files.isError ? errorText(files.error, "What changed didn't load.") : null, retry: () => void files.refetch(), expected: listed?.changes?.files }}
        loadContext={loadContext}
        loadFile={loadFile}
        reviewLink={reviewLink}
        from={
          <CameFromLine
            from={{ taskId, taskTitle: ofTask?.title ?? null, taskStatus: ofTask?.status ?? null, chatId, chatTitle: chat?.title ?? null }}
            taskLink={taskId ? <Link {...at.task({ id: taskId, title: ofTask?.title })} /> : undefined}
            onChat={chatId && beside.chat !== chatId ? showChat : undefined}
          />
        }
        ask={task ? <AskTask task={task} working={run !== null} /> : null}
      />
    </ChangePointing>
  );
}

export interface BranchDocumentProps {
  id: string;
  title: string;
  /** `acme/api`, and its name in Files. */
  repo: string;
  name: string;
  by: string | null;
  at: string | null;
  now: Date;
  facts: Pick<BranchFacts, "branch" | "checks">;
  view: BranchView;
  onOpenPull: () => void;
  opening: boolean;
  atWork: AtWork | null;
  detailed: boolean;
  files: { data?: Pick<ChangeSet, "files" | "moreFiles">; error: string | null; retry: () => void; /** How many come, where that is known. */ expected?: number };
  loadContext?: LoadContext;
  loadFile?: (file: DiffFile) => Promise<DiffFile>;
  reviewLink?: LinkTo;
  /** Where it came from. */
  from?: ReactNode;
  /** Where to ask for more, for a task's. */
  ask?: ReactNode;
}

/** Under the header: the same page as a pull request's, with what there is to say of a branch. */
export function BranchDocument({ id, title, repo, name, by, at, now, facts, view, onOpenPull, opening, atWork, detailed, files, loadContext, loadFile, reviewLink, from, ask }: BranchDocumentProps) {
  return (
    <ChangeColumn id={id}>
      <header className="flex min-w-0 flex-col gap-1.5">
        <PageTitle
          className={cn("items-start [&>:first-child]:basis-64", view.opens && "min-h-8 [&>:last-child]:-mb-1")}
          actions={
            view.opens ? (
              <Button size="page" shortcut="mod+enter" loading={opening} onClick={onOpenPull}>
                Open pull request
              </Button>
            ) : undefined
          }
        >
          {title}
        </PageTitle>
        <ChangeFacts repo={repo} name={name} by={by} at={at} now={now} hint="When it last changed">
          {detailed ? <BranchTag name={facts.branch} /> : null}
        </ChangeFacts>
        <HeadLines>{[atWork ? <WorkLine key="work" atWork={atWork} /> : null, view.note ? <span key="note">{view.note}</span> : null].filter(Boolean)}</HeadLines>
      </header>
      {files.data ? (
        <FileRows files={files.data.files} moreFiles={files.data.moreFiles.count} detailed={detailed} loadContext={loadContext} loadFile={loadFile} reviewLink={reviewLink} />
      ) : files.error ? (
        <FilesFailed message={files.error} onRetry={files.retry} />
      ) : (
        <FileRowsLoading rows={Math.min(files.expected || 1, 6)} />
      )}
      <ChangeLines>
        <BranchChecks checks={facts.checks} now={now} />
        {from}
      </ChangeLines>
      {ask}
    </ChangeColumn>
  );
}

function BranchMenu({ address, reviewLink, filesLink, github, from }: { address: () => string; reviewLink: LinkTo; filesLink?: LinkTo; github: string | null; from: { label: string; onOpen: () => void } | null }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<HeaderButton label="More" />} />
      <DropdownMenuContent align="end" className="w-56">
        {github ? <GithubItem url={github} /> : null}
        <CopyLinkItem address={address} />
        <DropdownMenuSeparator />
        <DropdownMenuItem render={reviewLink}>
          {itemIcon(CodeIcon)}
          Review the code
        </DropdownMenuItem>
        {filesLink ? (
          <DropdownMenuItem render={filesLink}>
            {itemIcon(GitBranchIcon)}
            See the branch's files
          </DropdownMenuItem>
        ) : null}
        {from ? (
          <DropdownMenuItem onClick={from.onOpen}>
            {itemIcon(BubbleChatIcon)}
            {from.label}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
