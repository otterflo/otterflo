import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { toast } from "@otterflo/ui/components/sonner";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import {
  Alert02Icon,
  CloudIcon,
  ComputerTerminal01Icon,
  Download04Icon,
  Folder01Icon,
  FolderCloudIcon,
  FolderCodeIcon,
  FolderGitIcon,
  GitBranchIcon,
  HugeiconsIcon,
  RepeatIcon,
  Shield01Icon,
  Tick02Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import { at } from "@/lib/links";
import { teamIconFor } from "@/lib/teams/team-icons";
import { bridgeErrorMessage, desktopFolders, type DesktopDrive, type FolderRow } from "./bridge";
import { folderName, folderSummary, keptBy, rowState, treeLines } from "./folder";
import { formatBytes } from "./format";
import { useClaudeCode, useDesktopDrives, useFolderBridge, useFolderPlan, useFolderStatus } from "./queries";

/**
 * Settings › This Mac › Drives › a workspace: how it lives on this Mac. A drive in Finder or a
 * workspace folder (D18a), and once it is a folder, the tree on this Mac (D18b).
 */
export function FolderPage() {
  const { drive: driveId } = useParams({ strict: false }) as { drive?: string };
  const drives = useDesktopDrives();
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
        <Header title="Workspace folder" description={drive ? "Update the Otterflo app to keep a workspace in a folder." : "That workspace isn’t signed in on this Mac."} />
        <Link {...at.drives()} className={cn(buttonVariants({ variant: "outline", size: "lg" }), "self-start rounded-sm")}>
          Back to Drives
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
      <p className="text-[13px] leading-[18px] text-muted-foreground">{description}</p>
    </header>
  );
}

/** A folder as Finder draws it. */
function FinderFolder({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="shrink-0">
      <path
        d="M3 7.5C3 6.12 4.12 5 5.5 5H9.17C9.7 5 10.21 5.21 10.59 5.59L11.91 6.91C12.29 7.29 12.8 7.5 13.33 7.5H18.5C19.88 7.5 21 8.62 21 10V16.5C21 17.88 19.88 19 18.5 19H5.5C4.12 19 3 17.88 3 16.5V7.5Z"
        fill="#7CB5F8"
        stroke="#3D8AE6"
        strokeWidth={size > 20 ? 1 : 1.2}
        strokeLinejoin="round"
      />
    </svg>
  );
}

// D18a ------------------------------------------------------------------------------------------

function ChooseFolder({ drive }: { drive: DesktopDrive }) {
  const bridge = useFolderBridge();
  const navigate = useNavigate();
  const claude = useClaudeCode();
  const [mode, setMode] = useState<"drive" | "folder">("folder");
  const [path, setPath] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const plan = useFolderPlan(drive, path);
  const device = claude.data?.device ?? "this Mac";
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
  return (
    <Column>
      <Header title={`${drive.workspace.name} on this Mac`} description={`Pick how the drive lives on ${device}. You can switch later.`} />
      <div role="radiogroup" aria-label="How it lives on this Mac" className="flex gap-3.5">
        <ModeCard
          selected={mode === "drive"}
          onSelect={() => setMode("drive")}
          icon={FolderCloudIcon}
          title="A drive in Finder"
          text="Files download when you open them. Best for most people."
          chips={["Uses little space", "Repos open in the browser"]}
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
      <div className="flex flex-col rounded-xl border border-border bg-background">
        {mode === "folder" ? (
          <>
            <div className="flex flex-col gap-2 border-b border-border px-4 py-3.5">
              <div className="flex items-center gap-2.5">
                <span className="w-16 shrink-0 text-[13px] leading-[18px] font-medium">Folder</span>
                <div className="flex h-8 min-w-0 grow items-center gap-2 rounded-sm border border-border bg-sidebar px-2.5">
                  <FinderFolder size={16} />
                  {plan.isPending ? (
                    <Skeleton className="h-3.5 w-32" />
                  ) : (
                    <span className="truncate font-mono text-[13px] leading-[18px]">{plan.data?.displayPath}</span>
                  )}
                </div>
                <Button variant="outline" size="lg" className="rounded-sm px-3 text-[13px] font-medium" disabled={busy} onClick={choose}>
                  Choose…
                </Button>
              </div>
              {check && !check.ok ? (
                <p role="alert" className="pl-[74px] text-xs text-destructive">
                  {check.message}
                </p>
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
              <Button variant="outline" size="lg" className="rounded-sm bg-background px-3 text-[13px] font-medium" onClick={back}>
                {drive.mode === "drive" ? "Keep the drive" : "Cancel"}
              </Button>
              <Button size="lg" className="rounded-sm px-3 text-[13px] font-medium" disabled={busy || !check?.ok} onClick={useFolder}>
                Use this folder
              </Button>
            </>
          ) : drive.mode === "drive" ? (
            <Button size="lg" className="rounded-sm px-3 text-[13px] font-medium" onClick={back}>
              Keep the drive
            </Button>
          ) : (
            <>
              <Button variant="outline" size="lg" className="rounded-sm bg-background px-3 text-[13px] font-medium" onClick={back}>
                Cancel
              </Button>
              <Button size="lg" className="rounded-sm px-3 text-[13px] font-medium" disabled={busy} onClick={useDrive}>
                Use the drive
              </Button>
            </>
          )}
        </div>
      </div>
    </Column>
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
        <span className="text-[13px] leading-[18px] text-muted-foreground">{text}</span>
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
        <span className="text-[13px] leading-[18px] font-medium">{title}</span>
        <span className="text-xs text-muted-foreground">{text}</span>
      </span>
    </li>
  );
}

// D18b ------------------------------------------------------------------------------------------

function FolderTree({ drive }: { drive: DesktopDrive }) {
  const bridge = useFolderBridge();
  const status = useFolderStatus(drive);
  const teams = useQuery({ ...teamsQuery(drive.workspace.id), retry: false });
  const [working, setWorking] = useState<string | null>(null);
  const options = { userId: drive.userId };
  const data = status.data;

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
  return (
    <Column>
      <Header title="Workspace folder" description={`${drive.workspace.name} lives in a real folder on this Mac.`} />
      <div className="flex items-center gap-3 rounded-xl border border-border bg-background px-4 py-3.5">
        <FinderFolder size={30} />
        <div className="flex min-w-0 grow flex-col gap-0.5">
          <span className="truncate font-mono text-sm leading-5 font-medium">{data?.displayPath ?? drive.displayPath}</span>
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
          className="h-[30px] rounded-sm px-2.5 text-[13px] font-medium"
          onClick={() => drive.path && void act("finder", () => bridge.revealInFinder(drive.path!))}
        >
          <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
          Show in Finder
        </Button>
        <Button
          variant="outline"
          size="lg"
          className="h-[30px] rounded-sm px-2.5 text-[13px] font-medium"
          onClick={() => drive.path && void act("terminal", () => bridge.openTerminal(drive.path!))}
        >
          <HugeiconsIcon icon={ComputerTerminal01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
          Open in Terminal
        </Button>
      </div>
      <div role="table" aria-label={`In ${data?.displayPath ?? "the folder"}`} className="flex flex-col rounded-xl border border-border bg-background">
        <div role="row" className="flex h-8 shrink-0 items-center gap-3 rounded-t-xl border-b border-border bg-sidebar px-4 text-xs font-medium text-muted-foreground">
          <span role="columnheader" className="grow truncate">
            In {data?.displayPath ?? drive.displayPath}
          </span>
          <span role="columnheader" className="w-[170px] shrink-0">
            Kept by
          </span>
          <span role="columnheader" className="w-[220px] shrink-0">
            On this Mac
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
            const team = row.kind === "team" ? teamOf(row) : undefined;
            const state = rowState(row);
            const busy = working === row.path;
            return (
              <div
                role="row"
                key={row.path}
                className={cn("flex h-[38px] shrink-0 items-center gap-3 border-b border-border pr-4 last:rounded-b-xl last:border-b-0", row.kind === "repo" && "bg-[#FBFAFF] dark:bg-tint/40")}
                style={{ paddingLeft: 16 + row.depth * 24 }}
              >
                <span role="cell" className="flex min-w-0 grow items-center gap-2">
                  {row.kind === "team" ? (
                    <TeamSquare color={team?.color} icon={teamIconFor(team)} size={16} className={cn(state.kind === "leftOut" && "opacity-50")} />
                  ) : row.kind === "repo" ? (
                    <HugeiconsIcon icon={FolderGitIcon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0" />
                  ) : (
                    <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  )}
                  <span className={cn("truncate text-[13px] leading-[18px]", row.kind === "repo" && "font-medium", state.kind === "leftOut" && "text-muted-foreground")}>
                    {row.name}
                  </span>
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
                <span role="cell" className={cn("flex w-[220px] shrink-0 items-center", state.kind === "cloning" ? "gap-2" : "gap-1.5")}>
                  <RowStatus
                    row={row}
                    busy={busy}
                    onPull={() => void act(row.path, () => bridge.pullRepo(drive.workspace.id, row.path, options))}
                    onRetry={() => void act(row.path, () => bridge.cloneRepo(drive.workspace.id, row.path, options))}
                    onAdd={() => void act(row.path, () => bridge.setLeftOut(drive.workspace.id, row.path, false, options))}
                  />
                </span>
              </div>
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
    </Column>
  );
}

/** A green disc with a check: up to date. */
function Done() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-3.5 shrink-0 text-success">
      <circle cx="12" cy="12" r="9" fill="currentColor" />
      <path d="M8 12.5L10.75 15L16 9.5" fill="none" stroke="white" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A ring with the busy part in indigo: cloning, or waiting to. */
function Ring({ spinning }: { spinning: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("size-3.5 shrink-0", spinning && "animate-spin motion-reduce:animate-none")}>
      <circle cx="12" cy="12" r="9" fill="none" className="stroke-tint" strokeWidth={3} />
      <path d="M12 3C16.97 3 21 7.03 21 12" fill="none" className={spinning ? "stroke-primary" : "stroke-border-focus"} strokeWidth={3} strokeLinecap="round" />
    </svg>
  );
}

function SmallButton({ onClick, busy, children }: { onClick: () => void; busy: boolean; children: ReactNode }) {
  return (
    <Button variant="outline" size="sm" className="h-[22px] shrink-0 rounded-[5px] bg-background px-2 text-xs font-medium" disabled={busy} onClick={onClick}>
      {children}
    </Button>
  );
}

function RowStatus({ row, busy, onPull, onRetry, onAdd }: { row: FolderRow; busy: boolean; onPull: () => void; onRetry: () => void; onAdd: () => void }) {
  const state = rowState(row);
  switch (state.kind) {
    case "ok":
      return (
        <>
          <Done />
          <span className="text-xs">{state.text}</span>
        </>
      );
    case "syncing":
      return (
        <>
          <HugeiconsIcon icon={RepeatIcon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-primary" />
          <span className="text-xs font-medium text-primary">{state.text}</span>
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
          <span className="min-w-0 grow truncate text-xs" title={state.text}>
            {state.text}
          </span>
          <SmallButton busy={busy} onClick={onRetry}>
            Try again
          </SmallButton>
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
