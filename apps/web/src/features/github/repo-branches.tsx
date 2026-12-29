import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Face } from "@otterflo/ui/components/face";
import { ListRow } from "@otterflo/ui/components/list-row";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { toast } from "@otterflo/ui/components/sonner";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tag } from "@otterflo/ui/components/tag";
import { composing } from "@otterflo/ui/lib/composing";
import { ArrowDown01Icon, CodeIcon, Copy01Icon, GitBranchIcon, HugeiconsIcon, Search01Icon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { toolName } from "@/features/chats/approval-text";
import { parseApprovals, type Approval } from "@/features/chats/run-types";
import { useNow } from "@/features/chats/use-now";
import { byWords } from "@/features/code/change-view";
import { GithubItem, itemIcon } from "@/features/code/menu-items";
import { useChangeChat } from "@/features/code/own-chat";
import { RowSkeletons, TryAgain } from "@/features/files/home/home-section";
import { AgentLogo } from "@/lib/agents";
import { pendingApprovalsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { at, type Target } from "@/lib/links";
import { firstName } from "@/lib/storage/authors";
import { pageTime } from "@/lib/time";
import { branchesQuery } from "./api";
import { branchUrl, chatBranchName, madeByText, plural, readGitPush, taskIdFromBranch } from "./format";
import { PullTag } from "./github-bits";
import { GithubNote } from "./github-note";
import type { RepoPlace } from "./repo-place";
import type { RepoBranch, RepoMount } from "./types";

// --- the menu that says which branch's files show --------------------------------------------------------

/** The repository's branches, whose each is and its pull request. */
export function BranchMenu({ mount, current, onPick, align = "start" }: { mount: RepoMount; current: string; onPick: (branch: string) => void; align?: "start" | "end" }) {
  const { workspace } = useActiveWorkspace();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const branches = useQuery({ ...branchesQuery(workspace.id, mount.id), enabled: open });
  const rows = branchRows(branches.data, mount, current).filter((branch) => branch.name.toLowerCase().includes(query.trim().toLowerCase()));
  const pick = (branch: RepoBranch) => {
    onPick(branch.name);
    setOpen(false);
    setQuery("");
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" className="max-w-72 min-w-0" aria-label={`Branch: ${current}`} />}>
        <HugeiconsIcon icon={GitBranchIcon} strokeWidth={1.75} data-icon="inline-start" aria-hidden />
        <span className="truncate">{current}</span>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} data-icon="inline-end" aria-hidden className="text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align={align} className="w-[358px] max-w-(--available-width) overflow-hidden p-0">
        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
          <HugeiconsIcon icon={Search01Icon} strokeWidth={1.75} aria-hidden className="size-4 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !composing(event.nativeEvent) && query.trim() && rows[0]) pick(rows[0]);
            }}
            placeholder="Find a branch"
            aria-label="Find a branch"
            className="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <div className="flex max-h-80 min-h-0 flex-col overflow-y-auto p-1.5">
          {branches.isPending && open ? (
            <div className="flex h-10 shrink-0 items-center px-2">
              <Spinner variant="current" className="size-3.5 text-muted-foreground" />
            </div>
          ) : null}
          {rows.map((branch) => {
            const note = branchNote(branch);
            return (
              <button
                key={branch.name}
                type="button"
                aria-current={branch.name === current || undefined}
                onClick={() => pick(branch)}
                className={cn(
                  "flex min-h-8 shrink-0 items-start gap-2.5 rounded-md px-2 py-1.5 text-left outline-none hover:bg-accent focus-visible:bg-accent",
                  branch.name === current && "bg-selected hover:bg-selected-hover focus-visible:bg-selected-hover",
                )}
              >
                <HugeiconsIcon icon={GitBranchIcon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span title={branch.name} className="truncate text-xs text-foreground">
                    {branch.name}
                  </span>
                  {note ? <span className="truncate text-xs text-muted-foreground">{note}</span> : null}
                </span>
                {branch.default ? <span className="shrink-0 text-xs text-muted-foreground">Default</span> : null}
                {branch.name === current ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="mt-0.5 size-3.5 shrink-0 text-foreground" /> : null}
              </button>
            );
          })}
        </div>
        <p className="shrink-0 border-t border-border px-3.5 py-2.5 text-xs text-muted-foreground">Tasks and chats make new branches.</p>
      </PopoverContent>
    </Popover>
  );
}

/** The menu's rows: what the API lists, else the default branch and the one in view. */
export function branchRows(branches: readonly RepoBranch[] | undefined, mount: RepoMount, current: string): RepoBranch[] {
  if (branches && branches.length > 0) return [...branches];
  const base = mount.defaultBranch ?? "main";
  const rows: RepoBranch[] = [{ name: base, default: true, task: null, pullRequest: null }];
  if (current !== base) rows.push({ name: current, default: false, task: null, pullRequest: null });
  return rows;
}

/** "ENG-12 · pull request #482", "ENG-15 · waits for an OK to push", "Sam Taylor · pull request #479". */
export function branchNote(branch: RepoBranch): string | null {
  if (branch.default) return null;
  const who = branch.task?.id ?? taskIdFromBranch(branch.name) ?? (branch.by ? madeByText(branch.by) : null);
  const what = branch.waitingPush ? "waits for an OK to push" : branch.pullRequest ? `pull request #${branch.pullRequest.number}` : null;
  return [who, what].filter(Boolean).join(" · ") || null;
}

// --- the list ----------------------------------------------------------------------------------------------

/** Whose OK a push to each branch of a repository waits for, as far as this person may know. */
export function waitingFor(approvals: readonly Approval[] | undefined, repo: string): Map<string, Approval["requestedFor"]> {
  const waits = new Map<string, Approval["requestedFor"]>();
  for (const approval of approvals ?? []) {
    const push = approval.status === "pending" && toolName(approval.tool) === "git_push" ? readGitPush(approval.input) : null;
    if (push?.repo.toLowerCase() === repo.toLowerCase()) waits.set(push.branch, approval.requestedFor);
  }
  return waits;
}

/** What a branch is called: what is made on it, else its own name. */
export const branchTitle = (branch: RepoBranch): string => branch.pullRequest?.title || branch.task?.title || branch.chat?.title || branch.name;

/** A task's or a chat's work, whether or not this person can open that. */
const isMade = (branch: RepoBranch) => Boolean(branch.task || branch.chat || branch.by?.agent || taskIdFromBranch(branch.name) || chatBranchName(branch.name));

/** Where a branch's change is. Null for one that is only code to this person. */
export function branchTarget(branch: RepoBranch, mount: Pick<RepoMount, "id" | "name">): Target | null {
  const named = { id: mount.id, repo: mount.name };
  if (branch.pullRequest?.state === "open") return at.pull(named, branch.pullRequest.number);
  if (branch.task) return at.branch(named, { taskId: branch.task.id });
  if (branch.chat) return at.branch(named, { chatId: branch.chat.id });
  return branch.pullRequest ? at.pull(named, branch.pullRequest.number) : null;
}

/** How many a server lists at most. */
const MOST = 100;

/** A repository's branches: what tasks and chats work on first, then the others. A row leads to its change, or to its files. */
export function RepoBranches({ mount, place }: { mount: RepoMount; place: RepoPlace }) {
  const { workspace } = useActiveWorkspace();
  const branches = useQuery(branchesQuery(workspace.id, mount.id));
  // The app reads these for the number at the Inbox already: no clock of its own.
  const approvals = useQuery({ ...pendingApprovalsQuery(workspace.id), refetchInterval: false, select: parseApprovals }).data;
  const waits = useMemo(() => waitingFor(approvals, mount.repo), [approvals, mount.repo]);
  const minute = useNow(60_000);
  const now = useMemo(() => new Date(minute), [minute]);
  if (!branches.data) {
    if (branches.isPending) return <RowSkeletons count={4} />;
    return <TryAgain onRetry={() => void branches.refetch()}>{failureText(branches.error, "The branches didn't load.")}</TryAgain>;
  }
  const made = branches.data.filter((branch) => !branch.default && isMade(branch));
  const others = branches.data.filter((branch) => !made.includes(branch));
  const rows = (list: readonly RepoBranch[], label: string) => (
    <ul aria-label={label}>
      {list.map((branch) => (
        <li key={branch.name}>
          <BranchRow mount={mount} branch={branch} place={place} waits={waits.get(branch.name) ?? null} now={now} />
        </li>
      ))}
    </ul>
  );
  return (
    <div className="flex flex-col gap-7">
      <section className="flex flex-col">
        <SectionTitle>From tasks and chats</SectionTitle>
        {made.length > 0 ? rows(made, "From tasks and chats") : <p className="text-sm text-muted-foreground">None yet. A task or a chat that changes code gets a branch of its own.</p>}
      </section>
      {others.length > 0 ? (
        <section className="flex flex-col">
          <SectionTitle>Other branches</SectionTitle>
          {rows(others, "Other branches")}
        </section>
      ) : null}
      {branches.data.length >= MOST ? <GithubNote message={`Only ${MOST} branches show here.`} url={`https://github.com/${mount.repo}/branches`} linkLabel="See all on GitHub" /> : null}
    </div>
  );
}

function BranchRow({ mount, branch, place, waits, now }: { mount: RepoMount; branch: RepoBranch; place: RepoPlace; waits: Approval["requestedFor"] | null; now: Date }) {
  const { me } = useActiveWorkspace();
  const changeChat = useChangeChat();
  const title = branchTitle(branch);
  const target = branchTarget(branch, mount);
  const files = { tab: "code", branch: branch.name } as const;
  const toFiles = place.link?.(files);
  const { agent = null, name = null } = branch.by ?? {};
  const onGithub = branch.sha !== null;
  return (
    <ListRow
      title={title}
      picture={
        agent ? (
          <AgentLogo agent={{ id: agent.id, logo: agent.id }} size={28} />
        ) : name ? (
          <Face aria-hidden name={name} />
        ) : (
          <HugeiconsIcon icon={GitBranchIcon} strokeWidth={1.5} aria-hidden className="size-5 text-muted-foreground" />
        )
      }
      note={[
        title === branch.name ? null : branch.name,
        // Its name mostly says which task's it is.
        branch.task && !branch.name.includes(branch.task.id) ? branch.task.id : null,
        byWords(branch.by ? { agent, person: { userId: null, name: name! } } : null, me.user.id),
        branch.pullRequest ? `#${branch.pullRequest.number}` : branch.waitingCommits || branch.ahead ? plural(branch.waitingCommits || branch.ahead!, "commit") : null,
      ]}
      tags={
        branch.default ? (
          <Tag tone="gray">Default</Tag>
        ) : waits?.userId === me.user.id ? (
          <Tag tone="amber">Waiting for you</Tag>
        ) : branch.waitingPush ? (
          <Tag tone="gray">{waits?.name ? `Waiting for ${firstName(waits.name)}` : "Waits for an OK"}</Tag>
        ) : branch.pullRequest ? (
          <PullTag pull={branch.pullRequest} />
        ) : onGithub ? null : (
          <Tag tone="gray">Not on GitHub yet</Tag>
        )
      }
      time={pageTime(branch.updatedAt, now)}
      render={target ? <Link {...target} search={changeChat(branch.chat?.id ?? null) as never} /> : toFiles}
      onClick={target || toFiles ? undefined : () => place.go(files)}
      menu={
        <DropdownMenu>
          <DropdownMenuTrigger render={<RowButton label={`More for ${title}`} />} />
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem render={toFiles} onClick={toFiles ? undefined : () => place.go(files)}>
              {itemIcon(CodeIcon)}
              See its files
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() =>
                void navigator.clipboard.writeText(branch.name).then(
                  () => toast.success("Name copied"),
                  () => toast.error("Couldn't copy the name"),
                )
              }
            >
              {itemIcon(Copy01Icon)}
              Copy its name
            </DropdownMenuItem>
            {onGithub ? <GithubItem url={branchUrl(mount.repo, branch.name)} /> : null}
          </DropdownMenuContent>
        </DropdownMenu>
      }
    />
  );
}
