import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { toast } from "@otterflo/ui/components/sonner";
import { Badge } from "@otterflo/ui/components/badge";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { OtterAppIcon } from "@otterflo/ui/components/otter-app-icon";
import { RadioCard, RadioGroup } from "@otterflo/ui/components/radio-group";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Tag } from "@otterflo/ui/components/tag";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Alert02Icon,
  ArrowRight02Icon,
  CloudDownloadIcon,
  CloudIcon,
  CloudOffIcon,
  ComputerTerminal01Icon,
  Download04Icon,
  FolderCloudIcon,
  FolderCodeIcon,
  FolderOpenIcon,
  GitBranchIcon,
  HugeiconsIcon,
  RepeatIcon,
  Shield01Icon,
  Upload02Icon,
} from "@otterflo/ui/lib/icons";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { cn } from "@otterflo/ui/lib/utils";
import { FolderIcon, TeamFolderSquare } from "@/features/files/file-icon";
import { RepoFolderIcon } from "@/features/github/github-bits";
import {
  CardHead,
  CardHeadSkeleton,
  CardStrip,
  ChosenMark,
  EmptyBox,
  LoadError,
  NarrowLine,
  PageNote,
  RowMenuButton,
  SettingsCard,
  SettingsPage,
  SkeletonRows,
} from "@/features/settings/settings-page";
import { teamsQuery } from "@/lib/api/queries";
import { at } from "@/lib/links";
import { bridgeErrorMessage, desktopFolders, type DesktopDrive, type FolderClash, type FolderRow } from "./bridge";
import { DRIVE_CLONES, folderName, folderSummary, keptBy, retryText, rowState, treeLines, type RowState } from "./folder";
import { DashedRing, Done, FinderFolder } from "./folder-glyphs";
import { formatBytes } from "./format";
import { LeaveOutDialog } from "./leave-out-dialog";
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
      <SettingsPage title="Workspace folder">
        <CardHeadSkeleton />
        <SkeletonRows rows={5} height="h-10" />
      </SettingsPage>
    );
  }
  if (drives.isError) {
    return (
      <SettingsPage title="Workspace folder">
        <LoadError error={new Error(bridgeErrorMessage(drives.error))} onRetry={() => void drives.refetch()} />
      </SettingsPage>
    );
  }
  if (!drive || !desktopFolders()) {
    return (
      <SettingsPage title="Workspace folder">
        <EmptyBox
          action={
            <Link {...at.drives()} className={cn(buttonVariants({ variant: "outline" }))}>
              {platform.drives ? "Back to Drives" : "Back to Folders"}
            </Link>
          }
        >
          {drive ? "Update the Otterflo app to keep a workspace in a folder." : "That workspace isn’t signed in on this computer."}
        </EmptyBox>
      </SettingsPage>
    );
  }
  return drive.mode === "folder" ? <FolderTree drive={drive} /> : <ChooseFolder drive={drive} />;
}

// D18a, with D23b ---------------------------------------------------------------------------

type Mode = "drive" | "folder";

function ChooseFolder({ drive }: { drive: DesktopDrive }) {
  const bridge = useFolderBridge();
  const navigate = useNavigate();
  const claude = useClaudeCode();
  const drives = useDesktopDrives();
  const platform = useDesktopPlatform();
  const [chosenMode, setMode] = useState<Mode>("folder");
  // Where a workspace can't be a drive (Windows, Linux), a folder is the only way.
  const mode = platform.drives ? chosenMode : "folder";
  const [path, setPath] = useState<string | null>(null);
  const [busy, setBusy] = useState<"choose" | "use" | null>(null);
  const plan = useFolderPlan(drive, path);
  const device = claude.data?.device ?? "this computer";
  const options = { userId: drive.userId };

  const run = async (what: "choose" | "use", action: () => Promise<unknown>) => {
    setBusy(what);
    try {
      await action();
    } catch (error) {
      toast.error(bridgeErrorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const choose = () =>
    void run("choose", async () => {
      const picked = await bridge.chooseFolder(plan.data?.path ?? null);
      if (picked) setPath(picked);
    });
  const useFolder = () =>
    void run("use", async () => {
      const target = plan.data?.path;
      if (!target) return;
      await bridge.setFolder(drive.workspace.id, target, { ...options, replaceDrive: plan.data?.drive ?? false });
      // The page turns into the folder's once the drives are read again.
      await drives.refetch();
    });
  const useDrive = () =>
    void run("use", async () => {
      await bridge.setDrive(drive.workspace.id, true, options);
      await drives.refetch();
    });
  const back = () => void navigate(at.drives());

  const lines = treeLines(plan.data?.tree ?? []);
  const check = plan.data?.check;
  const failed = check !== undefined && !check.ok;
  const suggestion = failed ? plan.data?.suggestion : null;
  const driveOn = drive.mode === "drive";
  return (
    <SettingsPage
      title={`${drive.workspace.name} on this computer`}
      description={platform.drives ? `Pick how the drive lives on ${device}. You can switch later.` : `Pick the folder it lives in on ${device}. You can move it later.`}
    >
      <div className="flex min-w-0 flex-col gap-4">
        {platform.drives ? (
          <RadioGroup
            aria-label="How it lives on this computer"
            value={mode}
            onValueChange={(value) => setMode(value as Mode)}
            className="grid-cols-2 gap-4 @max-[560px]/page:grid-cols-1"
          >
            <ModeCard
              value="drive"
              icon={FolderCloudIcon}
              title="A drive in Finder"
              text="Files download when you open them. Best for most people."
              chips={["Uses little space", "Repos cloned by git"]}
            />
            <ModeCard
              value="folder"
              icon={FolderCodeIcon}
              title="A workspace folder"
              text="A real folder with everything in it. Repos are cloned in place, so your editor and terminal just work."
              chips={["For developers", ...(plan.data?.size ? [`About ${formatBytes(plan.data.size)}`] : [])]}
            />
          </RadioGroup>
        ) : null}
        {mode === "folder" ? (
          <SettingsCard>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-5 py-4">
              <span className="w-16 shrink-0 text-[15px] leading-[22px] font-medium @max-[620px]/page:w-full">Folder</span>
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <div
                  className={cn(
                    "flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md border px-2.5",
                    check?.clash ? "border-destructive/40 bg-destructive/5" : "border-line-raised bg-muted",
                  )}
                >
                  <FinderFolder size={16} />
                  {plan.isPending ? (
                    <Skeleton className="h-3 w-32" />
                  ) : (
                    <span {...CUT} onPointerEnter={showCutText} className="truncate text-sm">
                      {plan.data?.displayPath}
                    </span>
                  )}
                </div>
                <Button variant="outline" disabled={busy !== null} onClick={choose}>
                  Choose…
                </Button>
              </div>
              {failed ? (
                <div className="flex w-full flex-col items-start gap-2 pl-20 @max-[620px]/page:pl-0">
                  <div role="alert" className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-destructive">
                    {check.clash ? <ClashPicture clash={check.clash} /> : null}
                    <span className="min-w-0">{check.clash?.line ?? check.message}</span>
                  </div>
                  {suggestion ? (
                    <Button variant="outline" className="max-w-full" onClick={() => setPath(suggestion.path)}>
                      <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={1.75} data-icon="inline-start" />
                      <span className="truncate">Use {suggestion.displayPath} instead</span>
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
            {plan.isError ? (
              <LoadError error={new Error(bridgeErrorMessage(plan.error))} onRetry={() => void plan.refetch()} />
            ) : (
              <div className="flex gap-x-8 gap-y-5 px-5 py-4 @max-[760px]/page:flex-col">
                {/* A long name scrolls in here, so the page stays as wide as it is. */}
                <div
                  role="group"
                  aria-label="What will be in the folder"
                  className="min-w-0 flex-1 overflow-x-auto font-mono text-xs leading-[21px] whitespace-pre"
                >
                  {plan.isPending ? (
                    <Skeleton className="h-40 w-64 max-w-full" />
                  ) : (
                    <>
                      {plan.data ? `${folderName(plan.data.path)}/` : ""}
                      {lines.map((line, index) => (
                        <div key={index}>
                          <span aria-hidden className="text-muted-foreground">
                            {line.prefix}
                          </span>
                          {/* The notes stand in a column of their own where there is room for one. */}
                          <span className={line.repo ? "font-medium" : undefined}>{line.name.trimEnd()}</span>
                          <span className="@max-[620px]/page:hidden">{line.name.slice(line.name.trimEnd().length)}</span>
                          {line.note ? <span className="text-muted-foreground @max-[620px]/page:ml-[2ch]">{line.note}</span> : null}
                        </div>
                      ))}
                    </>
                  )}
                </div>
                <ul className="flex w-[280px] shrink-0 flex-col gap-3.5 @max-[760px]/page:w-full">
                  <Point icon={RepeatIcon} title="Documents sync both ways" text="Same as the web, with every version" />
                  <Point icon={GitBranchIcon} title="Repos are cloned by git" text="You pull and push. Otterflo never writes inside them" />
                  <Point icon={Shield01Icon} title="Only folders you can open" text="Customer data stays on the web" />
                </ul>
              </div>
            )}
            <CardStrip
              icon={CloudDownloadIcon}
              action={
                <>
                  <Button variant="outline" onClick={back}>
                    {driveOn ? "Keep the drive" : "Cancel"}
                  </Button>
                  <Button shortcut="mod+enter" loading={busy === "use"} disabled={busy !== null || !check?.ok} onClick={useFolder}>
                    Use this folder
                  </Button>
                </>
              }
            >
              {/* D23b: say what happens to the drive. */}
              {driveOn && !failed ? "The drive turns off first. Its last changes upload." : null}
            </CardStrip>
          </SettingsCard>
        ) : driveOn ? (
          // D23b: the drive is on, and picking it changes nothing.
          <SettingsCard>
            <CardHead
              mark={<Done className="size-6" />}
              title={`${drive.workspace.name} is a drive now`}
              line={drive.displayPath}
              action={
                <Button shortcut="mod+enter" onClick={back}>
                  Keep the drive
                </Button>
              }
            />
          </SettingsCard>
        ) : (
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={back}>
              Cancel
            </Button>
            <Button shortcut="mod+enter" loading={busy === "use"} disabled={busy !== null} onClick={useDrive}>
              Use the drive
            </Button>
          </div>
        )}
      </div>
      {driveOn ? <DriveReposCard drive={drive} /> : null}
    </SettingsPage>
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

/**
 * The columns of what is on this computer: its name, who keeps it, how it stands, and its button. In a
 * page under 760px a repo's branch stands under its name, and under 620px how it stands does too.
 */
const TREE_GRID =
  "grid grid-cols-[minmax(0,1fr)_176px_250px_24px] items-center gap-x-3 gap-y-0.5 px-5 @max-[760px]/page:grid-cols-[minmax(0,1fr)_250px_24px] @max-[620px]/page:grid-cols-[minmax(0,1fr)_24px]";
const KEPT_BY = "@max-[760px]/page:hidden";
/** `last`: nothing stands after it, so it has that room too. */
const stands = (last: boolean) =>
  cn("flex min-w-0 items-center gap-1.5 @max-[620px]/page:col-span-full @max-[620px]/page:row-start-2 @max-[620px]/page:pl-[calc(var(--in,0px)+26px)]", last && "col-span-2");

function TreeHead({ children }: { children: ReactNode }) {
  return (
    <div role="row" className={cn(TREE_GRID, "h-9 shrink-0 text-xs text-muted-foreground")}>
      <span role="columnheader" {...CUT} onPointerEnter={showCutText} className="truncate">
        {children}
      </span>
      <span role="columnheader" className={KEPT_BY}>
        Kept by
      </span>
      <span role="columnheader" className="@max-[620px]/page:hidden">
        On this computer
      </span>
    </div>
  );
}

/** A row's name with its icon, `depth` folders in. In a narrow page a repo's branch stands under it. */
function TreeName({ row, icon, note, quiet = false, children }: { row: FolderRow; icon: ReactNode; note?: string; quiet?: boolean; children?: ReactNode }) {
  return (
    <span role="cell" className="flex min-w-0 items-center gap-2 pl-[var(--in,0px)]">
      <span className="flex w-[18px] shrink-0 justify-center">{icon}</span>
      <span className="flex min-w-0 flex-col">
        <span className="flex min-w-0 items-baseline gap-2">
          <span {...CUT} className={cn("truncate text-sm", row.kind === "repo" && "font-medium", quiet && "text-muted-foreground")}>
            {row.name}
          </span>
          {note ? (
            // It gives way before the name does.
            <span {...CUT} className="min-w-0 shrink-[99] truncate text-xs text-muted-foreground">
              {note}
            </span>
          ) : null}
        </span>
        {row.keptBy === "git" ? <NarrowLine under={760}>{keptBy(row)}</NarrowLine> : null}
      </span>
      {children}
    </span>
  );
}

/** Who keeps a row: git, with the branch, or Otterflo. */
function KeptBy({ row }: { row: FolderRow }) {
  const git = row.keptBy === "git";
  return (
    <span role="cell" className={cn("flex min-w-0 items-center gap-1.5", KEPT_BY)}>
      {row.keptBy === null ? null : (
        <>
          <HugeiconsIcon icon={git ? GitBranchIcon : RepeatIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span {...CUT} className={cn("truncate text-xs", git ? "text-foreground" : "text-muted-foreground")}>
            {keptBy(row)}
          </span>
        </>
      )}
    </span>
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
    <section className="flex min-w-0 flex-col gap-3">
      <SettingsCard>
        <div role="table" aria-label={`Repos in ${displayPath}`} className="flex flex-col">
          <TreeHead>Repos in {displayPath}</TreeHead>
          {rows.map((row) => {
            const state = rowState(row);
            // A clone not linked into the drive yet: its folder there hasn't gone yet.
            const unlinked = row.linked === false && ["ok", "pull", "push", "changes"].includes(state.kind);
            const reveal = row.localPath ? () => onReveal(row) : null;
            const own = reveal !== null && !(state.kind === "problem" && state.reveal);
            return (
              <div key={row.path} role="row" onPointerEnter={showCutText} className={cn(TREE_GRID, "min-h-10 border-t border-border py-1.5")}>
                <TreeName row={row} icon={<RepoFolderIcon />} note={unlinked ? "Not in the drive yet" : row.path} />
                <KeptBy row={row} />
                <span role="cell" className={stands(!own)}>
                  <RowStatus
                    row={row}
                    busy={working === row.path}
                    onPull={() => onPull(row)}
                    onRetry={() => onRetry(row)}
                    onReveal={reveal}
                    revealLabel={revealLabel}
                    onAdd={() => undefined}
                    onCancelLeaving={() => undefined}
                  />
                </span>
                {own ? (
                  <Tooltip>
                    <TooltipTrigger
                      render={<Button variant="ghost" size="icon-sm" aria-label={revealLabel.replace("Show in", `Show ${row.name} in`)} onClick={reveal} />}
                    >
                      <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={1.75} />
                    </TooltipTrigger>
                    <TooltipContent>{revealLabel}</TooltipContent>
                  </Tooltip>
                ) : null}
              </div>
            );
          })}
        </div>
      </SettingsCard>
      <PageNote icon={GitBranchIcon}>Each repo is a git clone in {DRIVE_CLONES}, linked into the drive. Only git and you change its files.</PageNote>
    </section>
  );
}

/** D23b: "iCloud + Otterflo = synced twice", the clash in one picture. */
function ClashPicture({ clash }: { clash: FolderClash }) {
  return (
    <span
      role="img"
      aria-label={`${clash.app} and Otterflo would sync it twice`}
      className="flex h-[26px] shrink-0 items-center gap-[5px] rounded-sm bg-tag-red px-2 text-2xs font-semibold text-tag-red-foreground"
    >
      <HugeiconsIcon icon={CloudIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
      {clash.app}
      <span className="font-normal">+</span>
      <OtterAppIcon size={20} />= synced twice
    </span>
  );
}

/** What lies on a card goes a step darker with it. */
const POINTED = "group-hover/mode:bg-secondary-hover group-focus-visible/mode:bg-secondary-hover";

function ModeCard({ value, icon, title, text, chips }: { value: Mode; icon: typeof FolderCodeIcon; title: string; text: string; chips: string[] }) {
  return (
    <RadioCard value={value} className="group/mode gap-3 rounded-xl bg-card p-4">
      <span className="flex items-start justify-between">
        <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-lg bg-chip text-chip-foreground", POINTED)}>
          <HugeiconsIcon icon={icon} strokeWidth={1.5} aria-hidden className="size-[22px]" />
        </span>
        <ChosenMark />
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="text-[15px] leading-[22px] font-semibold">{title}</span>
        <span className="text-sm text-muted-foreground">{text}</span>
      </span>
      <span className="mt-auto flex flex-wrap items-center gap-1.5">
        {chips.map((chip) => (
          <Badge key={chip} variant="secondary" className={POINTED}>
            {chip}
          </Badge>
        ))}
      </span>
    </RadioCard>
  );
}

function Point({ icon, title, text }: { icon: typeof RepeatIcon; title: string; text: string }) {
  return (
    <li className="flex items-start gap-2.5">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-chip text-chip-foreground">
        <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="size-[15px]" />
      </span>
      <span className="flex min-w-0 flex-col">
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
  const latest = useRef({ teamOf, addBack });
  latest.current = { teamOf, addBack };
  useEffect(() => {
    const { teamOf, addBack } = latest.current;
    for (const row of rows ?? []) {
      const asked = leaving.current.get(row.path);
      // Until it is out, the row says its changes upload first (or hasn't caught up yet).
      if (!asked || row.state !== "leftOut") continue;
      leaving.current.delete(row.path);
      setJustLeftOut(row.path);
      toast(`${row.name} is left out on this computer`, {
        icon: <TeamFolderSquare team={teamOf(row)} className="opacity-50" />,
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

  const where = data?.displayPath ?? drive.displayPath;
  return (
    <SettingsPage title="Workspace folder" description={`${drive.workspace.name} lives in a real folder on this computer.`}>
      <SettingsCard>
        <CardHead
          mark={<FinderFolder size={40} />}
          title={where}
          status={summary ? <Tag tone={summary.tone}>{summary.text}</Tag> : null}
          line={summary ? summary.line : "\u00a0"}
          action={
            <>
              <Button variant="outline" onClick={() => drive.path && void act("finder", () => bridge.revealInFinder(drive.path!))}>
                <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={1.75} data-icon="inline-start" />
                {reveal}
              </Button>
              <Button variant="outline" onClick={() => drive.path && void act("terminal", () => bridge.openTerminal(drive.path!))}>
                <HugeiconsIcon icon={ComputerTerminal01Icon} strokeWidth={1.75} data-icon="inline-start" />
                Open in Terminal
              </Button>
            </>
          }
        />
      </SettingsCard>
      <AgentFilesProblem drive={drive} />
      <section className="flex min-w-0 flex-col gap-3">
        {status.isPending ? (
          <SkeletonRows rows={5} height="h-10" />
        ) : status.isError ? (
          <LoadError error={new Error(bridgeErrorMessage(status.error))} onRetry={() => void status.refetch()} />
        ) : (
          <SettingsCard>
            <div role="table" aria-label={`In ${where ?? "the folder"}`} className="flex flex-col">
              <TreeHead>In {where}</TreeHead>
              {status.data.rows.map((row) => {
                const state = rowState(row);
                const path = local(row);
                // D26: a team folder that syncs has its own menu, with Leave out.
                const menu = row.kind === "team" && (state.kind === "ok" || state.kind === "syncing" || state.kind === "leaving");
                return (
                  <Fragment key={row.path}>
                    <div
                      role="row"
                      onPointerEnter={showCutText}
                      className={cn(TREE_GRID, "min-h-10 border-t border-border py-1.5", justLeftOut === row.path && "bg-accent")}
                      style={{ "--in": `${row.depth * 24}px` } as CSSProperties}
                    >
                      <TreeName
                        row={row}
                        quiet={state.kind === "leftOut"}
                        icon={
                          row.kind === "team" ? (
                            <TeamFolderSquare team={teamOf(row)} className={cn(state.kind === "leftOut" && "opacity-50")} />
                          ) : row.kind === "repo" ? (
                            <RepoFolderIcon />
                          ) : (
                            <FolderIcon />
                          )
                        }
                      >
                        <ReadOnlyTag row={row} />
                      </TreeName>
                      <KeptBy row={row} />
                      <span role="cell" className={stands(!menu)}>
                        <RowStatus
                          row={row}
                          busy={working === row.path}
                          onPull={() => void act(row.path, () => bridge.pullRepo(drive.workspace.id, row.path, options))}
                          onRetry={() => void act(row.path, () => bridge.cloneRepo(drive.workspace.id, row.path, options))}
                          onReveal={path ? () => void act(row.path, () => bridge.revealInFinder(path)) : null}
                          revealLabel={reveal}
                          onAdd={() => void addBack(row)}
                          onCancelLeaving={() => void cancelLeaving(row)}
                        />
                      </span>
                      {menu ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger render={<RowMenuButton label={`More for ${row.name}`} />} />
                          <DropdownMenuContent align="end" className="w-[290px]">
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
                              <DropdownMenuItem className="h-auto items-start py-1.5" onClick={() => void cancelLeaving(row)}>
                                <HugeiconsIcon icon={RepeatIcon} strokeWidth={1.5} className="mt-0.5" />
                                <MenuWords title="Keep it on this computer" line="It keeps syncing here, as before." />
                              </DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem className="h-auto items-start py-1.5" onClick={() => setLeavingOut(row)}>
                                <HugeiconsIcon icon={CloudOffIcon} strokeWidth={1.5} className="mt-0.5" />
                                <MenuWords title="Leave out on this computer…" line="It stays in Otterflo. Add it back anytime." />
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : null}
                    </div>
                    <CantSyncRows row={row} root={root} revealLabel={reveal} onReveal={(path) => void act(path, () => bridge.revealInFinder(path))} />
                  </Fragment>
                );
              })}
            </div>
          </SettingsCard>
        )}
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          <PageNote icon={RepeatIcon}>Otterflo syncs documents both ways</PageNote>
          <PageNote icon={GitBranchIcon}>Inside a repo, only git and you change files</PageNote>
        </div>
      </section>
      <LeaveOutDialog
        row={leavingOut}
        rows={data?.rows ?? []}
        displayPath={data?.displayPath ?? drive.displayPath ?? ""}
        teamOf={teamOf}
        trash={trashName(platform)}
        onCancel={() => setLeavingOut(null)}
        onLeave={leaveOut}
      />
    </SettingsPage>
  );
}

/** A menu item's words, with what happens under them. */
function MenuWords({ title, line }: { title: string; line: string }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span>{title}</span>
      <span className="text-xs text-muted-foreground">{line}</span>
    </span>
  );
}

/** A ring with the busy part in the main color: cloning, or waiting to. */
export function Ring({ spinning }: { spinning: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("size-3.5 shrink-0", spinning && "animate-spin motion-reduce:animate-none")}>
      <circle cx="12" cy="12" r="9" fill="none" className="stroke-meter-track" strokeWidth={3} />
      <path d="M12 3C16.97 3 21 7.03 21 12" fill="none" className={spinning ? "stroke-primary" : "stroke-line-number"} strokeWidth={3} strokeLinecap="round" />
    </svg>
  );
}

function SmallButton({ onClick, busy, children, ...props }: { onClick: () => void; busy: boolean; children: ReactNode; "aria-label"?: string; title?: string }) {
  return (
    <Button variant="outline" size="sm" loading={busy} onClick={onClick} {...props}>
      {children}
    </Button>
  );
}

const STATE_ICON: Partial<Record<RowState["kind"], { icon: typeof RepeatIcon; className: string }>> = {
  leaving: { icon: RepeatIcon, className: "text-link" },
  syncing: { icon: RepeatIcon, className: "text-link" },
  pull: { icon: Download04Icon, className: "text-link" },
  push: { icon: Upload02Icon, className: "text-link" },
  leftOut: { icon: CloudIcon, className: "text-muted-foreground" },
};

/** How a row stands: its sign and its words, then what can be done about it. Amber only for what waits for the person. */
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
  const sign = STATE_ICON[state.kind];
  const icon = sign ? <HugeiconsIcon icon={sign.icon} strokeWidth={1.75} aria-hidden className={cn("size-3.5 shrink-0", sign.className)} /> : null;
  const words = (className?: string, title?: string) => (
    <span className={cn("min-w-0 truncate text-xs", className)} title={title}>
      {state.text}
    </span>
  );
  switch (state.kind) {
    case "ok":
      return (
        <>
          <Done />
          {words()}
        </>
      );
    case "leaving":
      // Its changes upload first; until they have, Cancel keeps it here (as Add would bring it back).
      return (
        <>
          {icon}
          {words("grow", row.message ?? undefined)}
          <SmallButton busy={busy} onClick={onCancelLeaving} aria-label={`Keep ${row.name} on this computer`} title="Stop leaving it out: it keeps syncing here">
            Cancel
          </SmallButton>
        </>
      );
    case "syncing":
    case "push":
      return (
        <>
          {icon}
          {words()}
        </>
      );
    case "pull":
      return (
        <>
          {icon}
          {words("grow")}
          <SmallButton busy={busy} onClick={onPull}>
            Pull
          </SmallButton>
        </>
      );
    case "changes":
      return (
        <>
          <span aria-hidden className="mx-1 size-1.5 shrink-0 rounded-full bg-link" />
          {words()}
        </>
      );
    case "cloning":
      return (
        <>
          <Ring spinning />
          {words("shrink-0")}
          <span
            role="progressbar"
            aria-label="Cloning"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round((row.progress ?? 0) * 100)}
            className="ml-0.5 flex h-[5px] w-20 shrink-0 overflow-hidden rounded-full bg-meter-track"
          >
            <span className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${Math.round((row.progress ?? 0) * 100)}%` }} />
          </span>
        </>
      );
    case "waiting":
      return (
        <>
          <Ring spinning={false} />
          {words("text-muted-foreground")}
        </>
      );
    case "problem":
      return (
        <>
          {/* What lies in the way is the person's to move; a clone that failed went wrong. */}
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className={cn("size-3.5 shrink-0", state.reveal ? "text-warning" : "text-destructive")} />
          {/* The short state stays whole beside its two buttons, as D24b draws it (in a fixed lane it shrinks instead); the tooltip has the whole story and the next try. */}
          <span
            className={cn("text-xs", state.reveal && !fit ? "grow whitespace-nowrap @max-[620px]/page:min-w-0 @max-[620px]/page:truncate" : "min-w-0 grow truncate")}
            title={[state.detail ?? state.text, retryText(row.retryAt, Date.now())].filter(Boolean).join(" · ")}
          >
            {state.text}
          </span>
          {state.reveal && onReveal ? (
            <Tooltip>
              <TooltipTrigger render={<Button variant="outline" size="icon-sm" aria-label={revealLabel} onClick={onReveal} />}>
                <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={1.75} />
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
          {words("text-muted-foreground")}
        </>
      );
    case "leftOut":
      return (
        <>
          {icon}
          {words("grow text-muted-foreground")}
          {state.action === "add" ? (
            <SmallButton busy={busy} onClick={onAdd}>
              Add
            </SmallButton>
          ) : null}
        </>
      );
  }
}
