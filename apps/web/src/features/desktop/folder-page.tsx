import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { toast } from "@otterflo/ui/components/sonner";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Alert02Icon,
  ArrowRight02Icon,
  CloudDownloadIcon,
  CloudIcon,
  CloudOffIcon,
  ComputerTerminal01Icon,
  Download04Icon,
  Folder01Icon,
  FolderCloudIcon,
  FolderCodeIcon,
  FolderGitIcon,
  FolderOpenIcon,
  GitBranchIcon,
  HugeiconsIcon,
  MoreHorizontalIcon,
  RepeatIcon,
  Shield01Icon,
  Tick02Icon,
  Upload02Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import { at } from "@/lib/links";
import { teamIconFor } from "@/lib/teams/team-icons";
import { bridgeErrorMessage, desktopFolders, type DesktopDrive, type FolderClash, type FolderRow } from "./bridge";
import { DRIVE_CLONES, folderName, folderSummary, keptBy, retryText, rowState, treeLines } from "./folder";
import { DashedRing, Done, FinderFolder } from "./folder-glyphs";
import { formatBytes } from "./format";
import { LeaveOutDialog, type TeamLook } from "./leave-out-dialog";
import { localPath, revealLabel, trashName } from "./platform";
import { useClaudeCode, useDesktopDrives, useDesktopPlatform, useDriveRepos, useFolderBridge, useFolderPlan, useFolderStatus } from "./queries";
import { AgentFilesProblem, CantSyncRows, ReadOnlyTag, useKeptAsideToasts } from "./agents-folder";

/**
 * Settings › This computer › Drives › a workspace: how it lives on this computer. A drive in
 * Finder or a workspace folder (D18a, with D23b's footer and error line; only the folder where a
 * workspace can't be a drive), and once it is a folder, the tree on this computer (D18b, with
 * D24b's repo states and D26–D28's leaving a team folder out).
 */
export function FolderPage() {
  const { drive: driveId } = useParams({ strict: false }) as { drive?: string };
  const drives = useDesktopDrives();
  const platform = useDesktopPlatform();
  const drive = drives.data?.find((item) => item.id === driveId);
  if (drives.isPending) {
    return (
      <Column>
        <Skeleton className="h-12 w-80" />
        <Skeleton className="h-[181px] rounded-xl" />
      </Column>
    );
  }
  if (!drive || !desktopFolders()) {
    return (
      <Column>
        <Header title="Workspace folder" description={drive ? "Update the Otterflo app to keep a workspace in a folder." : "That workspace isn’t signed in on this computer."} />
        <Link {...at.drives()} className={cn(buttonVariants({ variant: "outline", size: "lg" }), "self-start rounded-sm")}>
          {platform.drives ? "Back to Drives" : "Back to Folders"}
        </Link>
      </Column>
    );
  }
  return drive.mode === "folder" ? <FolderTree drive={drive} /> : <ChooseFolder drive={drive} />;
}

/** The page's column: 896 wide, centered, as the boards draw it. */
function Column({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center px-6">
      <div className="flex w-full max-w-[896px] min-w-0 flex-col gap-4 pt-7 pb-8">{children}</div>
    </div>
  );
}

function Header({ title, description }: { title: string; description: string }) {
  return (
    <header className="flex flex-col gap-1">
      <h1 className="text-[22px] leading-7 font-semibold tracking-[-0.01em]">{title}</h1>
      <p className="text-sm text-muted-foreground">{description}</p>
    </header>
  );
}

// D18a, with D23b ---------------------------------------------------------------------------

function ChooseFolder({ drive }: { drive: DesktopDrive }) {
  const bridge = useFolderBridge();
  const navigate = useNavigate();
  const claude = useClaudeCode();
  const platform = useDesktopPlatform();
  const [chosenMode, setMode] = useState<"drive" | "folder">("folder");
  // Where a workspace can't be a drive (Windows, Linux), a folder is the only way.
  const mode = platform.drives ? chosenMode : "folder";
  const [path, setPath] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const plan = useFolderPlan(drive, path);
  const device = claude.data?.device ?? "this computer";
  const options = { userId: drive.userId };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast.error(bridgeErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const choose = () =>
    void run(async () => {
      const picked = await bridge.chooseFolder(plan.data?.path ?? null);
      if (picked) setPath(picked);
    });
  const useFolder = () =>
    void run(async () => {
      const target = plan.data?.path;
      if (!target) return;
      await bridge.setFolder(drive.workspace.id, target, { ...options, replaceDrive: plan.data?.drive ?? false });
    });
  const useDrive = () => void run(() => bridge.setDrive(drive.workspace.id, true, options));
  const back = () => void navigate(at.drives());

  const lines = treeLines(plan.data?.tree ?? []);
  const check = plan.data?.check;
  const failed = check !== undefined && !check.ok;
  const suggestion = failed ? plan.data?.suggestion : null;
  const driveOn = drive.mode === "drive";
  return (
    <Column>
      <Header
        title={`${drive.workspace.name} on this computer`}
        description={platform.drives ? `Pick how the drive lives on ${device}. You can switch later.` : `Pick the folder it lives in on ${device}. You can move it later.`}
      />
      {platform.drives ? (
        <div role="radiogroup" aria-label="How it lives on this computer" className="flex gap-3.5">
          <ModeCard
            selected={mode === "drive"}
            onSelect={() => setMode("drive")}
            icon={FolderCloudIcon}
            title="A drive in Finder"
            text="Files download when you open them. Best for most people."
            chips={["Uses little space", "Repos cloned by git"]}
          />
          <ModeCard
            selected={mode === "folder"}
            onSelect={() => setMode("folder")}
            icon={FolderCodeIcon}
            title="A workspace folder"
            text="A real folder with everything in it. Repos are cloned in place, so your editor and terminal just work."
            chips={["For developers", ...(plan.data?.size ? [`About ${formatBytes(plan.data.size)}`] : [])]}
          />
        </div>
      ) : null}
      {mode === "drive" && driveOn ? (
        // D23b: the drive is on, and picking it changes nothing.
        <div className="flex items-center gap-2.5 rounded-xl border border-border bg-background px-4 py-3">
          <Done className="size-[18px]" />
          <div className="flex min-w-0 grow flex-col">
            <span className="text-sm font-medium">{drive.workspace.name} is a drive now</span>
            {drive.displayPath ? <span className="truncate text-xs text-muted-foreground">{drive.displayPath}</span> : null}
          </div>
          <Button size="lg" className="rounded-sm px-3 text-sm font-medium" onClick={back}>
            Keep the drive
          </Button>
        </div>
      ) : (
        <div className="flex flex-col rounded-xl border border-border bg-background">
          {mode === "folder" ? (
            <>
              <div className="flex flex-col gap-2.5 border-b border-border px-4 py-3.5">
                <div className="flex items-center gap-2.5">
                  <span className="w-16 shrink-0 text-sm font-medium">Folder</span>
                  <div
                    className={cn(
                      "flex h-8 min-w-0 grow items-center gap-2 rounded-sm border px-2.5",
                      check?.clash ? "border-destructive/40 bg-destructive/[0.04]" : "border-border bg-sidebar",
                    )}
                  >
                    <FinderFolder size={16} />
                    {plan.isPending ? (
                      <Skeleton className="h-3.5 w-32" />
                    ) : (
                      <span className="truncate text-sm">{plan.data?.displayPath}</span>
                    )}
                  </div>
                  <Button variant="outline" size="lg" className="rounded-sm px-3 text-sm font-medium" disabled={busy} onClick={choose}>
                    Choose…
                  </Button>
                </div>
                {failed && check.clash ? (
                  <div role="alert" className="flex items-center gap-2.5 pl-[74px]">
                    <ClashPicture clash={check.clash} />
                    <span className="min-w-0 grow text-xs text-destructive">{check.clash.line}</span>
                  </div>
                ) : failed ? (
                  <p role="alert" className="pl-[74px] text-xs text-destructive">
                    {check.message}
                  </p>
                ) : null}
                {suggestion ? (
                  <div className="flex items-center pl-[74px]">
                    <button
                      type="button"
                      onClick={() => setPath(suggestion.path)}
                      className="flex h-[26px] items-center gap-1.5 rounded-sm bg-tint px-[9px] text-xs font-medium text-primary outline-none hover:bg-tint/70 focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={2.25} aria-hidden className="size-3" />
                      <span>
                        Use {suggestion.displayPath} instead
                      </span>
                    </button>
                  </div>
                ) : null}
              </div>
              <div className="flex gap-6 px-4 py-3.5">
                <div aria-label="What will be in the folder" className="grow font-mono text-xs leading-[21px] whitespace-pre">
                  {plan.isPending ? (
                    <Skeleton className="h-40 w-64" />
                  ) : (
                    <>
                      {plan.data ? `${folderName(plan.data.path)}/` : ""}
                      {lines.map((line, index) => (
                        <div key={index}>
                          {line.prefix}
                          <span className={line.repo ? "text-primary" : undefined}>{line.name}</span>
                          {line.note ? <span className="text-muted-foreground">{line.note}</span> : null}
                        </div>
                      ))}
                    </>
                  )}
                </div>
                <ul className="flex w-[280px] shrink-0 flex-col gap-3">
                  <Point icon={RepeatIcon} title="Documents sync both ways" text="Same as the web, with Rewind" />
                  <Point icon={GitBranchIcon} tinted title="Repos are cloned by git" text="You pull and push. Otterflo never writes inside them" />
                  <Point icon={Shield01Icon} title="Only folders you can open" text="Customer data stays on the web" />
                </ul>
              </div>
            </>
          ) : null}
          <div className={cn("flex items-center justify-end gap-2 bg-sidebar px-4 py-3", mode === "folder" ? "rounded-b-xl border-t border-border" : "rounded-xl")}>
            {mode === "folder" ? (
              <>
                {driveOn && !failed ? (
                  // D23b: say what happens to the drive.
                  <span className="flex min-w-0 grow items-center gap-2 text-xs text-muted-foreground">
                    <HugeiconsIcon icon={CloudDownloadIcon} strokeWidth={1.75} aria-hidden className="size-[15px] shrink-0" />
                    The drive turns off first. Its last changes upload.
                  </span>
                ) : null}
                <Button variant="outline" size="lg" className="rounded-sm bg-background px-3 text-sm font-medium" onClick={back}>
                  {driveOn ? "Keep the drive" : "Cancel"}
                </Button>
                <Button size="lg" className="rounded-sm px-3 text-sm font-medium" disabled={busy || !check?.ok} onClick={useFolder}>
                  Use this folder
                </Button>
              </>
            ) : (
              <>
                <Button variant="outline" size="lg" className="rounded-sm bg-background px-3 text-sm font-medium" onClick={back}>
                  Cancel
                </Button>
                <Button size="lg" className="rounded-sm px-3 text-sm font-medium" disabled={busy} onClick={useDrive}>
                  Use the drive
                </Button>
              </>
            )}
          </div>
        </div>
      )}
      {driveOn ? <DriveReposCard drive={drive} /> : null}
    </Column>
  );
}

/**
 * The drive's repos (contracts/desktop.md, "Repo folders on a drive"): each cloned by git outside
 * the drive and linked in at its path, as D18b's repo rows. Apps from before it show nothing.
 */
function DriveReposCard({ drive }: { drive: DesktopDrive }) {
  const bridge = useFolderBridge();
  const platform = useDesktopPlatform();
  const { repos } = useDriveRepos(drive);
  const [working, setWorking] = useState<string | null>(null);
  if (!repos || repos.length === 0) return null;
  const options = { userId: drive.userId };
  const act = async (key: string, action: () => Promise<void>) => {
    setWorking(key);
    try {
      await action();
    } catch (error) {
      toast.error(bridgeErrorMessage(error));
    } finally {
      setWorking(null);
    }
  };
  return (
    <DriveRepoRows
      rows={repos}
      displayPath={drive.displayPath ?? drive.name}
      working={working}
      onPull={(row) => void act(row.path, () => bridge.pullRepo(drive.workspace.id, row.path, options))}
      onRetry={(row) => void act(row.path, () => bridge.cloneRepo(drive.workspace.id, row.path, options))}
      onReveal={(row) => row.localPath && void act(row.path, () => bridge.revealInFinder(row.localPath!))}
      revealLabel={revealLabel(platform)}
    />
  );
}

/** The drive's repo rows: name and path in the drive, "git · <branch>", the state, and Show in Finder (the clone). */
export function DriveRepoRows({
  rows,
  displayPath,
  working,
  onPull,
  onRetry,
  onReveal,
  revealLabel = "Show in Finder",
}: {
  rows: readonly FolderRow[];
  displayPath: string;
  working: string | null;
  onPull: (row: FolderRow) => void;
  onRetry: (row: FolderRow) => void;
  onReveal: (row: FolderRow) => void;
  /** "Show in Finder": drives are the Mac's. */
  revealLabel?: string;
}) {
  return (
    <section className="flex flex-col gap-2.5">
      <div role="table" aria-label={`Repos in ${displayPath}`} className="flex flex-col rounded-xl border border-border bg-background">
        <div role="row" className="flex h-8 shrink-0 items-center gap-3 rounded-t-xl border-b border-border bg-sidebar px-4 text-xs font-medium text-muted-foreground">
          <span role="columnheader" className="grow truncate">
            Repos in {displayPath}
          </span>
          <span role="columnheader" className="w-[170px] shrink-0">
            Kept by
          </span>
          <span role="columnheader" className="w-[236px] shrink-0">
            On this computer
          </span>
        </div>
        {rows.map((row) => {
          const state = rowState(row);
          const busy = working === row.path;
          // A clone not linked into the drive yet: its folder there hasn't gone yet.
          const unlinked = row.linked === false && ["ok", "pull", "push", "changes"].includes(state.kind);
          const reveal = row.localPath ? () => onReveal(row) : null;
          return (
            <div
              key={row.path}
              role="row"
              className="group/row flex h-[38px] shrink-0 items-center gap-3 border-b border-border bg-[#FBFAFF] px-4 last:rounded-b-xl last:border-b-0 dark:bg-tint/40"
            >
              <span role="cell" className="flex min-w-0 grow items-center gap-2">
                <HugeiconsIcon icon={FolderGitIcon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0" />
                <span className="truncate text-sm font-medium">{row.name}</span>
                <span className="truncate text-xs text-muted-foreground">{unlinked ? "Not in the drive yet" : row.path}</span>
              </span>
              <span role="cell" className="flex w-[170px] shrink-0 items-center gap-1.5">
                <HugeiconsIcon icon={GitBranchIcon} strokeWidth={2} aria-hidden className="size-[13px] shrink-0 text-primary" />
                <span className="truncate text-xs font-medium text-primary">{keptBy(row)}</span>
              </span>
              <span role="cell" className={cn("flex w-[236px] shrink-0 items-center", state.kind === "cloning" ? "gap-2" : "gap-1.5")}>
                <RowStatus
                  row={row}
                  busy={busy}
                  onPull={() => onPull(row)}
                  onRetry={() => onRetry(row)}
                  onReveal={reveal}
                  revealLabel={revealLabel}
                  onAdd={() => undefined}
                  onCancelLeaving={() => undefined}
                />
                {reveal && !(state.kind === "problem" && state.reveal) ? (
                  <>
                    <span className="grow" />
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={revealLabel.replace("Show in", `Show ${row.name} in`)}
                            className="opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
                            onClick={reveal}
                          />
                        }
                      >
                        <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={1.75} className="size-[15px]" />
                      </TooltipTrigger>
                      <TooltipContent>{revealLabel}</TooltipContent>
                    </Tooltip>
                  </>
                ) : null}
              </span>
            </div>
          );
        })}
      </div>
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <HugeiconsIcon icon={GitBranchIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
        Each repo is a git clone in {DRIVE_CLONES}, linked into the drive. Only git and you change its files.
      </span>
    </section>
  );
}

/** D23b: "iCloud + Otterflo = synced twice", the clash in one picture. */
function ClashPicture({ clash }: { clash: FolderClash }) {
  return (
    <span aria-label={`${clash.app} and Otterflo would sync it twice`} className="flex h-[26px] shrink-0 items-center gap-[5px] rounded-sm bg-destructive/10 px-2">
      <HugeiconsIcon icon={CloudIcon} strokeWidth={1.75} aria-hidden className="size-3.5 text-destructive" />
      <span aria-hidden className="text-[11px] leading-[14px] font-semibold text-destructive">
        {clash.app}
      </span>
      <span aria-hidden className="text-[11px] leading-[14px] text-destructive">
        +
      </span>
      <OtterMark size={20} />
      <span aria-hidden className="text-[11px] leading-[14px] font-semibold text-destructive">
        = synced twice
      </span>
    </span>
  );
}

function ModeCard({
  selected,
  onSelect,
  icon,
  title,
  text,
  chips,
}: {
  selected: boolean;
  onSelect: () => void;
  icon: typeof FolderCodeIcon;
  title: string;
  text: string;
  chips: string[];
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        "flex grow basis-0 flex-col gap-3 rounded-xl p-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
        selected ? "border-[1.5px] border-primary bg-tint" : "border border-border bg-background hover:border-border-focus",
      )}
    >
      <span className="flex items-center justify-between">
        <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-lg", selected ? "bg-background" : "bg-muted")}>
          <HugeiconsIcon icon={icon} strokeWidth={1.5} aria-hidden className={cn("size-[22px]", selected ? "text-primary" : "text-foreground")} />
        </span>
        <span
          aria-hidden
          className={cn(
            "flex size-[18px] shrink-0 items-center justify-center rounded-full border-[1.5px]",
            selected ? "border-primary bg-background" : "border-border-focus",
          )}
        >
          {selected ? <span className="size-[9px] rounded-full bg-primary" /> : null}
        </span>
      </span>
      <span className="flex flex-col gap-1">
        <span className="text-sm leading-5 font-semibold">{title}</span>
        <span className="text-sm text-muted-foreground">{text}</span>
      </span>
      <span className="flex flex-wrap items-center gap-1.5">
        {chips.map((chip) => (
          <span key={chip} className={cn("flex h-[22px] items-center rounded-[5px] px-[7px] text-xs", selected ? "bg-background" : "bg-muted")}>
            {chip}
          </span>
        ))}
      </span>
    </button>
  );
}

function Point({ icon, title, text, tinted = false }: { icon: typeof RepeatIcon; title: string; text: string; tinted?: boolean }) {
  return (
    <li className="flex items-start gap-2.5">
      <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-[7px]", tinted ? "bg-tint" : "bg-muted")}>
        <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className={cn("size-[15px]", tinted ? "text-primary" : "text-foreground")} />
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="text-sm font-medium">{title}</span>
        <span className="text-xs text-muted-foreground">{text}</span>
      </span>
    </li>
  );
}

// D18b, with D24b and D26–D28 ---------------------------------------------------------------

/** How long a team folder just left out stays highlighted, with its toast (D28). */
const LEFT_OUT_TOAST_MS = 8000;

function FolderTree({ drive }: { drive: DesktopDrive }) {
  const bridge = useFolderBridge();
  const platform = useDesktopPlatform();
  const reveal = revealLabel(platform);
  const status = useFolderStatus(drive);
  const teams = useQuery({ ...teamsQuery(drive.workspace.id), retry: false });
  const [working, setWorking] = useState<string | null>(null);
  const [leavingOut, setLeavingOut] = useState<FolderRow | null>(null);
  // Team folders being left out from this page, with the changes that upload first, for D28's toast.
  const leaving = useRef(new Map<string, { name: string; pending: number }>());
  const [justLeftOut, setJustLeftOut] = useState<string | null>(null);
  const options = { userId: drive.userId };
  const data = status.data;
  const root = data?.path ?? drive.path;
  useKeptAsideToasts(data?.rows);

  const act = async (key: string, action: () => Promise<void>) => {
    setWorking(key);
    try {
      await action();
    } catch (error) {
      toast.error(bridgeErrorMessage(error));
    } finally {
      setWorking(null);
    }
  };

  const summary = data ? folderSummary(data) : null;
  const teamOf = (row: FolderRow) => teams.data?.find((team) => team.name.toLowerCase() === row.name.toLowerCase());
  const teamLook: TeamLook = (row) => {
    const team = teamOf(row);
    return { color: team?.color, icon: teamIconFor(team) };
  };
  const local = (row: FolderRow) => (root ? localPath(root, row.path) : null);
  const addBack = (row: FolderRow) => {
    leaving.current.delete(row.path);
    return act(row.path, () => bridge.setLeftOut(drive.workspace.id, row.path, false, options));
  };
  // A team folder still leaving (its changes not uploaded yet, maybe stuck offline): it stays, as Add would bring it back.
  const cancelLeaving = (row: FolderRow) => {
    leaving.current.delete(row.path);
    return act(row.path, async () => {
      await bridge.setLeftOut(drive.workspace.id, row.path, false, options);
      toast(`${row.name} stays on this computer`, { description: "It keeps syncing here, as before." });
    });
  };

  // D28: once a team folder left out here is out (its changes uploaded), say so, with Undo.
  const rows = data?.rows;
  const latest = useRef({ teamLook, addBack });
  latest.current = { teamLook, addBack };
  useEffect(() => {
    const { teamLook, addBack } = latest.current;
    for (const row of rows ?? []) {
      const asked = leaving.current.get(row.path);
      // Until it is out, the row says its changes upload first (or hasn't caught up yet).
      if (!asked || row.state !== "leftOut") continue;
      leaving.current.delete(row.path);
      setJustLeftOut(row.path);
      const look = teamLook(row);
      toast(`${row.name} is left out on this computer`, {
        icon: <TeamSquare color={look.color} icon={look.icon} size={16} className="opacity-50" />,
        ...(asked.pending > 0 ? { description: `${asked.pending} ${asked.pending === 1 ? "change" : "changes"} uploaded first` } : {}),
        duration: LEFT_OUT_TOAST_MS,
        action: { label: "Undo", onClick: () => void addBack(row) },
        onAutoClose: () => setJustLeftOut((path) => (path === row.path ? null : path)),
        onDismiss: () => setJustLeftOut((path) => (path === row.path ? null : path)),
      });
    }
  }, [rows]);

  const leaveOut = (row: FolderRow, trash: boolean) => {
    setLeavingOut(null);
    leaving.current.set(row.path, { name: row.name, pending: row.pending });
    void act(row.path, async () => {
      try {
        await bridge.setLeftOut(drive.workspace.id, row.path, true, { ...options, trash });
      } catch (error) {
        leaving.current.delete(row.path);
        throw error;
      }
    });
  };

  return (
    <Column>
      <Header title="Workspace folder" description={`${drive.workspace.name} lives in a real folder on this computer.`} />
      <div className="flex items-center gap-3 rounded-xl border border-border bg-background px-4 py-3.5">
        <FinderFolder size={30} />
        <div className="flex min-w-0 grow flex-col gap-0.5">
          <span className="truncate text-sm leading-5 font-medium">{data?.displayPath ?? drive.displayPath}</span>
          {summary ? (
            <span className="flex items-center gap-1.5">
              {summary.tone === "ok" ? (
                <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-[13px] text-success" />
              ) : summary.tone === "busy" ? (
                <HugeiconsIcon icon={RepeatIcon} strokeWidth={2} aria-hidden className="size-[13px] text-primary" />
              ) : summary.tone === "warn" ? (
                <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="size-[13px] text-warning" />
              ) : null}
              <span className="truncate text-xs text-muted-foreground">{summary.text}</span>
            </span>
          ) : (
            <Skeleton className="h-3.5 w-64" />
          )}
        </div>
        <Button
          variant="outline"
          size="lg"
          className="h-[30px] rounded-sm px-2.5 text-sm font-medium"
          onClick={() => drive.path && void act("finder", () => bridge.revealInFinder(drive.path!))}
        >
          <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
          {reveal}
        </Button>
        <Button
          variant="outline"
          size="lg"
          className="h-[30px] rounded-sm px-2.5 text-sm font-medium"
          onClick={() => drive.path && void act("terminal", () => bridge.openTerminal(drive.path!))}
        >
          <HugeiconsIcon icon={ComputerTerminal01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
          Open in Terminal
        </Button>
      </div>
      <AgentFilesProblem drive={drive} />
      <div role="table" aria-label={`In ${data?.displayPath ?? "the folder"}`} className="flex flex-col rounded-xl border border-border bg-background">
        <div role="row" className="flex h-8 shrink-0 items-center gap-3 rounded-t-xl border-b border-border bg-sidebar px-4 text-xs font-medium text-muted-foreground">
          <span role="columnheader" className="grow truncate">
            In {data?.displayPath ?? drive.displayPath}
          </span>
          <span role="columnheader" className="w-[170px] shrink-0">
            Kept by
          </span>
          <span role="columnheader" className="w-[236px] shrink-0">
            On this computer
          </span>
        </div>
        {status.isPending ? (
          <div className="flex flex-col gap-1 p-2">
            <Skeleton className="h-7" />
            <Skeleton className="h-7" />
            <Skeleton className="h-7" />
          </div>
        ) : (
          (data?.rows ?? []).map((row) => {
            const look = row.kind === "team" ? teamLook(row) : null;
            const state = rowState(row);
            const busy = working === row.path;
            const path = local(row);
            // D26: a team folder that syncs has its own menu, with Leave out.
            const menu = row.kind === "team" && (state.kind === "ok" || state.kind === "syncing" || state.kind === "leaving");
            return (
              <Fragment key={row.path}>
                <div
                  role="row"
                  className={cn(
                    "group/row flex h-[38px] shrink-0 items-center gap-3 border-b border-border pr-4 last:rounded-b-xl last:border-b-0",
                    row.kind === "repo" && "bg-[#FBFAFF] dark:bg-tint/40",
                    menu && "hover:bg-[#FAFAFB] dark:hover:bg-accent/40",
                    justLeftOut === row.path && "bg-tint/50",
                  )}
                  style={{ paddingLeft: 16 + row.depth * 24 }}
                >
                  <span role="cell" className="flex min-w-0 grow items-center gap-2">
                    {look ? (
                      <TeamSquare color={look.color} icon={look.icon} size={16} className={cn(state.kind === "leftOut" && "opacity-50")} />
                    ) : row.kind === "repo" ? (
                      <HugeiconsIcon icon={FolderGitIcon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0" />
                    ) : (
                      <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                    )}
                    <span className={cn("truncate text-sm", row.kind === "repo" && "font-medium", state.kind === "leftOut" && "text-muted-foreground")}>
                      {row.name}
                    </span>
                    <ReadOnlyTag row={row} />
                  </span>
                  <span role="cell" className="flex w-[170px] shrink-0 items-center gap-1.5">
                    {row.keptBy === "git" ? (
                      <>
                        <HugeiconsIcon icon={GitBranchIcon} strokeWidth={2} aria-hidden className="size-[13px] shrink-0 text-primary" />
                        <span className="truncate text-xs font-medium text-primary">{keptBy(row)}</span>
                      </>
                    ) : row.keptBy === "otterflo" ? (
                      <>
                        <HugeiconsIcon icon={RepeatIcon} strokeWidth={2} aria-hidden className="size-[13px] shrink-0 text-muted-foreground" />
                        <span className="truncate text-xs text-muted-foreground">{keptBy(row)}</span>
                      </>
                    ) : null}
                  </span>
                  <span role="cell" className={cn("flex w-[236px] shrink-0 items-center", state.kind === "cloning" ? "gap-2" : "gap-1.5")}>
                    <RowStatus
                      row={row}
                      busy={busy}
                      onPull={() => void act(row.path, () => bridge.pullRepo(drive.workspace.id, row.path, options))}
                      onRetry={() => void act(row.path, () => bridge.cloneRepo(drive.workspace.id, row.path, options))}
                      onReveal={path ? () => void act(row.path, () => bridge.revealInFinder(path)) : null}
                      revealLabel={reveal}
                      onAdd={() => void addBack(row)}
                      onCancelLeaving={() => void cancelLeaving(row)}
                    />
                    {menu ? (
                      <>
                        <span className="grow" />
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`More for ${row.name}`}
                                className="opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-[popup-open]:bg-accent data-[popup-open]:opacity-100"
                              />
                            }
                          >
                            <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} className="size-[15px]" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-[252px]">
                            <DropdownMenuItem disabled={!path} onClick={() => path && void act(row.path, () => bridge.revealInFinder(path))}>
                              <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={1.5} />
                              {reveal}
                            </DropdownMenuItem>
                            <DropdownMenuItem disabled={!path} onClick={() => path && void act(row.path, () => bridge.openTerminal(path))}>
                              <HugeiconsIcon icon={ComputerTerminal01Icon} strokeWidth={1.5} />
                              Open in Terminal
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            {state.kind === "leaving" ? (
                              <>
                                <DropdownMenuItem onClick={() => void cancelLeaving(row)}>
                                  <HugeiconsIcon icon={RepeatIcon} strokeWidth={1.5} />
                                  Keep it on this computer
                                </DropdownMenuItem>
                                <p className="pt-0.5 pr-2 pb-1.5 pl-[31px] text-[11px] leading-[14px] text-muted-foreground">It keeps syncing here, as before.</p>
                              </>
                            ) : (
                              <>
                                <DropdownMenuItem onClick={() => setLeavingOut(row)}>
                                  <HugeiconsIcon icon={CloudOffIcon} strokeWidth={1.5} />
                                  Leave out on this computer…
                                </DropdownMenuItem>
                                <p className="pt-0.5 pr-2 pb-1.5 pl-[31px] text-[11px] leading-[14px] text-muted-foreground">It stays in Otterflo. Add it back anytime.</p>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </>
                    ) : null}
                  </span>
                </div>
                <CantSyncRows row={row} root={root} revealLabel={reveal} onReveal={(path) => void act(path, () => bridge.revealInFinder(path))} />
              </Fragment>
            );
          })
        )}
      </div>
      <div className="flex items-center gap-[18px]">
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <HugeiconsIcon icon={RepeatIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
          Otterflo syncs documents both ways
        </span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <HugeiconsIcon icon={GitBranchIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
          Inside a repo, only git and you change files
        </span>
      </div>
      <LeaveOutDialog
        row={leavingOut}
        rows={data?.rows ?? []}
        displayPath={data?.displayPath ?? drive.displayPath ?? ""}
        teamLook={teamLook}
        trash={trashName(platform)}
        onCancel={() => setLeavingOut(null)}
        onLeave={leaveOut}
      />
    </Column>
  );
}

/** A ring with the busy part in indigo: cloning, or waiting to. */
export function Ring({ spinning }: { spinning: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("size-3.5 shrink-0", spinning && "animate-spin motion-reduce:animate-none")}>
      <circle cx="12" cy="12" r="9" fill="none" className="stroke-tint" strokeWidth={3} />
      <path d="M12 3C16.97 3 21 7.03 21 12" fill="none" className={spinning ? "stroke-primary" : "stroke-border-focus"} strokeWidth={3} strokeLinecap="round" />
    </svg>
  );
}

function SmallButton({ onClick, busy, children }: { onClick: () => void; busy: boolean; children: ReactNode }) {
  return (
    <Button variant="outline" size="sm" className="h-6 shrink-0 rounded-[5px] bg-background px-2 text-xs font-medium" disabled={busy} onClick={onClick}>
      {children}
    </Button>
  );
}

export function RowStatus({
  row,
  busy,
  onPull,
  onRetry,
  onReveal,
  revealLabel = "Show in Finder",
  onAdd,
  onCancelLeaving,
  fit = false,
}: {
  row: FolderRow;
  busy: boolean;
  onPull: () => void;
  onRetry: () => void;
  onReveal: (() => void) | null;
  /** "Show in Finder", "Show in File Explorer", "Show in Files". */
  revealLabel?: string;
  onAdd: () => void;
  /** A team folder being left out stays: its Cancel. */
  onCancelLeaving: () => void;
  /** In a fixed lane: the state's words shrink (whole in their tooltip), so the buttons keep their place at its end. */
  fit?: boolean;
}) {
  const state = rowState(row);
  switch (state.kind) {
    case "ok":
      return (
        <>
          <Done />
          <span className="text-xs">{state.text}</span>
        </>
      );
    case "leaving":
      // Its changes upload first; until they have, Cancel keeps it here (as Add would bring it back).
      return (
        <>
          <HugeiconsIcon icon={RepeatIcon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-primary" />
          <span className="min-w-0 truncate text-xs font-medium text-primary" title={row.message ?? undefined}>
            {state.text}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={onCancelLeaving}
            aria-label={`Keep ${row.name} on this computer`}
            title="Stop leaving it out: it keeps syncing here"
            className="shrink-0 text-xs font-medium text-muted-foreground hover:text-foreground hover:underline disabled:opacity-50"
          >
            Cancel
          </button>
        </>
      );
    case "syncing":
      return (
        <>
          <HugeiconsIcon icon={RepeatIcon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-primary" />
          <span className="truncate text-xs font-medium text-primary">{state.text}</span>
        </>
      );
    case "pull":
      return (
        <>
          <HugeiconsIcon icon={Download04Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-warning" />
          <span className="min-w-0 grow truncate text-xs">{state.text}</span>
          <SmallButton busy={busy} onClick={onPull}>
            Pull
          </SmallButton>
        </>
      );
    case "push":
      return (
        <>
          <HugeiconsIcon icon={Upload02Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-agent" />
          <span className="truncate text-xs">{state.text}</span>
        </>
      );
    case "changes":
      return (
        <>
          <span aria-hidden className="mx-[3px] size-[7px] shrink-0 rounded-full bg-agent" />
          <span className="truncate text-xs">{state.text}</span>
        </>
      );
    case "cloning":
      return (
        <>
          <Ring spinning />
          <span className="text-xs">{state.text}</span>
          <span
            role="progressbar"
            aria-label="Cloning"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round((row.progress ?? 0) * 100)}
            className="flex h-[5px] w-20 shrink-0 overflow-hidden rounded-[3px] bg-muted"
          >
            <span className="h-full rounded-[3px] bg-primary transition-[width]" style={{ width: `${Math.round((row.progress ?? 0) * 100)}%` }} />
          </span>
        </>
      );
    case "waiting":
      return (
        <>
          <Ring spinning={false} />
          <span className="text-xs text-muted-foreground">{state.text}</span>
        </>
      );
    case "problem":
      return (
        <>
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-warning" />
          {/* The short state stays whole beside its two buttons, as D24b draws it (in a fixed lane it shrinks instead); the tooltip has the whole story and the next try. */}
          <span
            className={cn("text-xs", state.reveal && !fit ? "grow whitespace-nowrap" : "min-w-0 grow truncate")}
            title={[state.detail ?? state.text, retryText(row.retryAt, Date.now())].filter(Boolean).join(" · ")}
          >
            {state.text}
          </span>
          {state.reveal && onReveal ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button variant="outline" size="sm" aria-label={revealLabel} className="size-6 shrink-0 rounded-[5px] bg-background px-0" onClick={onReveal} />
                }
              >
                <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={1.75} className="size-3" />
              </TooltipTrigger>
              <TooltipContent>{revealLabel}</TooltipContent>
            </Tooltip>
          ) : null}
          <SmallButton busy={busy} onClick={onRetry}>
            Try again
          </SmallButton>
        </>
      );
    case "checkout":
      return (
        <>
          <DashedRing />
          <span className="truncate text-xs text-muted-foreground">{state.text}</span>
        </>
      );
    case "leftOut":
      return (
        <>
          <HugeiconsIcon icon={CloudIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate text-xs text-muted-foreground">{state.text}</span>
          {state.action === "add" ? (
            <button type="button" disabled={busy} onClick={onAdd} className="text-xs font-medium text-primary hover:underline disabled:opacity-50">
              Add
            </button>
          ) : null}
        </>
      );
  }
}
