import { useQueries, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { OtterLockup } from "@otterflo/ui/components/otter-lockup";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Switch } from "@otterflo/ui/components/switch";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import {
  Add01Icon,
  CloudIcon,
  HugeiconsIcon,
  LaptopIcon,
  SourceCodeIcon,
  SparklesIcon,
  Tick02Icon,
  UserMultipleIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import { roleLabel } from "@/lib/api/use-workspace";
import { teamIconFor } from "@/lib/teams/team-icons";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { accountInitials } from "./accounts";
import { bridgeErrorMessage, type DesktopAccount, type DesktopPlatform, type DesktopWorkspace } from "./bridge";
import { ClaudeCodeMark } from "./claude-code-actions";
import { FinderFolder } from "./folder-glyphs";
import { desktopKeys, useBridge, useDesktopAccounts, useDesktopDrives, useDesktopPlatform, useFolderBridge } from "./queries";
import { WindowTitleBar } from "./window-title-bar";
import { addAccount as addAccountInBrowser } from "./sign-in";
import { markSwitching } from "./switching";

/**
 * First run (D10): set up this computer in three steps, signing in through the browser, choosing
 * which workspaces are drives, and whether their files stay on this computer. Where a workspace
 * can't be a drive (Windows, Linux), each chosen workspace becomes a workspace folder instead, and
 * the third step picks the folders. Shown while no account is signed in, and when the last one
 * signs out.
 */
export function SetupPage() {
  const bridge = useBridge();
  const platform = useDesktopPlatform();
  const accounts = useDesktopAccounts();
  const active = accounts.data?.find((account) => account.active) ?? null;
  const [waiting, setWaiting] = useState(false);
  const [step, setStep] = useState<"sign-in" | "drives">("sign-in");
  const [off, setOff] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (id: string, on: boolean) =>
    setOff((previous) => {
      const next = new Set(previous);
      if (on) next.delete(id);
      else next.add(id);
      return next;
    });
  const chosen = active?.workspaces.filter((workspace) => !off.has(workspace.id)) ?? [];

  // Signed in (now or before): on to the drives.
  useEffect(() => {
    if (active) setStep("drives");
  }, [active?.userId]);

  // Only the latest sign-in counts: opening the browser again replaces the one before.
  const attempt = useRef(0);
  async function signIn() {
    const mine = ++attempt.current;
    setWaiting(true);
    const added = await addAccountInBrowser(bridge);
    if (mine !== attempt.current) return;
    setWaiting(false);
    if (added) setStep("drives");
  }

  const signedIn = step === "drives" && active !== null;
  return (
    <div className="flex h-svh flex-col overflow-hidden bg-background text-foreground">
      <WindowTitleBar title="Set up Otterflo" />
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[440px] shrink-0 flex-col gap-7 overflow-y-auto border-r border-border bg-sidebar px-9 py-10">
          {/* The outlined lockup (L-IO-10), never the mark beside live text. */}
          <OtterLockup capHeight={24} />
          <div className="flex flex-col gap-1.5 pt-1">
            <h1 className="text-[22px] leading-7 font-semibold tracking-[-0.015em]">Set up this computer</h1>
            <p className="text-sm leading-5 text-muted-foreground">Three steps. You can change all of them later.</p>
          </div>
          <Step number={1} done={signedIn} title="Sign in to Otterflo">
            {signedIn && active ? (
              <>
                <AccountCard account={active} onSwitch={() => void signIn()} />
                <button
                  type="button"
                  onClick={() => void signIn()}
                  className="flex h-[26px] items-center gap-2 pl-1 text-sm font-medium text-link outline-none hover:underline focus-visible:underline"
                >
                  <HugeiconsIcon icon={Add01Icon} strokeWidth={2} aria-hidden className="size-3.5" />
                  Add another account
                  <span className="text-xs font-normal text-muted-foreground">· any time later</span>
                </button>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">In your browser, so Otterflo never sees your password.</p>
            )}
          </Step>
          <Step number={2} done={signedIn} title={platform.drives ? "Choose your drives" : "Choose your workspaces"} muted={!signedIn}>
            {signedIn && active ? <DriveChoices account={active} off={off} onToggle={toggle} drives={platform.drives} /> : null}
          </Step>
          <Step number={3} current={signedIn} title={platform.drives ? "Keep files on this computer?" : "Pick their folders"} muted={!signedIn}>
            <p className="text-xs text-muted-foreground">{platform.drives ? "Online-only, or downloaded" : "Real folders, synced both ways"}</p>
          </Step>
        </aside>
        <main className="flex min-w-0 flex-1 flex-col items-center justify-center overflow-y-auto px-10 pb-10">
          {signedIn && active ? (
            platform.drives ? (
              <KeepStep account={active} chosen={chosen} onBack={() => setStep("sign-in")} />
            ) : (
              <FolderStep account={active} chosen={chosen} platform={platform} onBack={() => setStep("sign-in")} />
            )
          ) : (
            <SignInStep waiting={waiting} drives={platform.drives} onSignIn={() => void signIn()} />
          )}
        </main>
      </div>
    </div>
  );
}

function Step({
  number,
  title,
  done = false,
  current = false,
  muted = false,
  children,
}: {
  number: number;
  title: string;
  done?: boolean;
  current?: boolean;
  muted?: boolean;
  children?: ReactNode;
}) {
  return (
    <section className={cn("flex gap-3", muted && "opacity-60")} aria-current={current ? "step" : undefined}>
      <span
        aria-hidden
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
          done ? "bg-tint text-primary" : current ? "bg-primary text-primary-foreground" : "border border-border-focus text-muted-foreground",
        )}
      >
        {done ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.5} className="size-[13px]" /> : number}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2.5 pt-0.5">
        <h2 className="text-[14px] leading-5 font-semibold">{title}</h2>
        {children}
      </div>
    </section>
  );
}

function AccountCard({ account, onSwitch }: { account: DesktopAccount; onSwitch: () => void }) {
  return (
    <div className="flex items-center gap-2.5 rounded-lg border border-border bg-background px-3 py-2.5">
      <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-full bg-tint text-xs font-semibold text-primary">
        {accountInitials(account)}
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{account.name || account.email}</span>
        <span className="truncate text-xs text-muted-foreground">{account.email} · Otterflo account</span>
      </div>
      <button type="button" onClick={onSwitch} className="text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
        Switch
      </button>
    </div>
  );
}

/** The workspaces turned off in step 2: every one is a drive unless turned off here. */
function DriveChoices({
  account,
  off,
  onToggle,
  drives,
}: {
  account: DesktopAccount;
  off: ReadonlySet<string>;
  onToggle: (id: string, on: boolean) => void;
  /** Workspaces become drives (macOS), or folders. */
  drives: boolean;
}) {
  if (account.workspaces.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        {drives ? "No workspaces yet. Make one in Otterflo, and it becomes a drive." : "No workspaces yet. Make one in Otterflo, and it gets a folder here."}
      </p>
    );
  }
  return (
    <div className="flex flex-col overflow-clip rounded-lg border border-border bg-background">
      {account.workspaces.map((workspace) => (
        <div key={workspace.id} className="flex h-11 items-center gap-2.5 border-b border-border px-3 last:border-b-0">
          <WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={24} />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-medium">{workspace.name}</span>
            <span className="truncate text-xs text-muted-foreground">{roleLabel(workspace.role)}</span>
          </div>
          <Switch checked={!off.has(workspace.id)} onCheckedChange={(on) => onToggle(workspace.id, on)} aria-label={drives ? `${workspace.name} as a drive` : `${workspace.name} as a folder`} />
        </div>
      ))}
    </div>
  );
}

function SignInStep({ waiting, drives, onSignIn }: { waiting: boolean; drives: boolean; onSignIn: () => void }) {
  return (
    <ShortcutScope page className="flex w-full max-w-[520px] flex-col gap-6">
      <div className="flex flex-col gap-1.5">
        <h2 className="text-2xl leading-[30px] font-semibold tracking-[-0.015em]">Sign in to Otterflo</h2>
        <p className="text-[14px] leading-5 text-muted-foreground">
          Your browser opens to sign in, then brings you back here. Each workspace then becomes {drives ? "a drive in Finder" : "a folder on this computer"}.
        </p>
      </div>
      <div className="flex items-center gap-3">
        <Button size="lg" shortcut="mod+enter" disabled={waiting} onClick={onSignIn}>
          {waiting ? <Spinner className="size-3.5" /> : null}
          {waiting ? "Waiting for your browser…" : "Sign in with your browser"}
        </Button>
        {waiting ? (
          <Button variant="ghost" size="lg" onClick={onSignIn}>
            Open it again
          </Button>
        ) : null}
      </div>
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <ClaudeCodeMark size={14} />
        Claude Code stays yours: you sign in to it with your own Claude plan, never through Otterflo.
      </p>
    </ShortcutScope>
  );
}

function KeepStep({ account, chosen, onBack }: { account: DesktopAccount; chosen: DesktopWorkspace[]; onBack: () => void }) {
  const bridge = useBridge();
  const drives = useDesktopDrives();
  const [keep, setKeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const first = chosen[0] ?? null;
  const teams = useQuery({ ...teamsQuery(first?.id ?? ""), enabled: first !== null });
  const finderName = (workspace: DesktopWorkspace) =>
    drives.data?.find((drive) => drive.userId === account.userId && drive.workspace.id === workspace.id)?.name ?? workspace.name;
  const sortedTeams = useMemo(() => [...(teams.data ?? [])].sort((a, b) => Number(b.isGeneral) - Number(a.isGeneral)), [teams.data]);

  async function finish() {
    setBusy(true);
    try {
      for (const workspace of account.workspaces) {
        const on = chosen.some((item) => item.id === workspace.id);
        await bridge.setDrive(workspace.id, on, { userId: account.userId });
      }
      const made = (await bridge.drives()).filter((drive) => drive.userId === account.userId && drive.on && drive.path);
      if (keep) for (const drive of made) await bridge.keepOnThisMac(drive.path!, true);
      if (made[0]?.path) await bridge.revealInFinder(made[0].path);
      markSwitching();
      window.location.assign(first ? `/w/${encodeURIComponent(first.slug)}` : "/");
    } catch (error) {
      setBusy(false);
      toast.error(bridgeErrorMessage(error));
    }
  }

  if (account.workspaces.length === 0) return <NoWorkspace becomes="a drive on this computer" />;

  return (
    <ShortcutScope page className="flex w-full max-w-[680px] flex-col gap-6">
      <div className="flex flex-col gap-1.5">
        <h2 className="text-2xl leading-[30px] font-semibold tracking-[-0.015em]">Your workspaces are now drives</h2>
        <p className="text-[14px] leading-5 text-muted-foreground">Each one shows in Finder under Locations. Files match Otterflo, both ways.</p>
      </div>
      <div role="radiogroup" aria-label="Keep files on this computer?" className="flex gap-2.5">
        <Choice
          checked={!keep}
          onSelect={() => setKeep(false)}
          icon={CloudIcon}
          title="Online-only until opened"
          badge="Default"
          text="Almost no space used. A file downloads when you open it."
        />
        <Choice checked={keep} onSelect={() => setKeep(true)} icon={LaptopIcon} title="Keep on this Mac" text="Everything downloaded. Works offline." />
      </div>
      <Diagram account={account} chosen={chosen} finderName={finderName} />
      {first ? (
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold">Team folders in the {first.name} drive</span>
            {sortedTeams.length ? <span className="text-xs text-muted-foreground">All {sortedTeams.length}</span> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {sortedTeams.map((team) => (
              <span key={team.id} className="flex h-8 items-center gap-2 rounded-md border border-border pr-3 pl-2 text-sm font-medium">
                <span aria-hidden className="flex size-4 items-center justify-center rounded-[4px] bg-primary text-primary-foreground">
                  <HugeiconsIcon icon={Tick02Icon} strokeWidth={3} className="size-2.5" />
                </span>
                <TeamSquare color={team.color} icon={teamIconFor(team)} size={16} className="size-[18px] rounded-[5px]" />
                {team.name}
              </span>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">Every team folder syncs, and new ones appear too.</p>
        </div>
      ) : null}
      <div className="flex items-center justify-between border-t border-border pt-4">
        <Button variant="outline" size="lg" shortcut="mod+[" onClick={onBack}>
          Back
        </Button>
        <Button size="lg" shortcut="mod+enter" disabled={busy || chosen.length === 0} onClick={() => void finish()}>
          {busy ? <Spinner className="size-3.5" /> : null}
          Open Finder
        </Button>
      </div>
    </ShortcutScope>
  );
}

/** Signed in with no workspace: make one first. */
function NoWorkspace({ becomes }: { becomes: string }) {
  return (
    <div className="flex w-full max-w-[520px] flex-col gap-4">
      <h2 className="text-2xl leading-[30px] font-semibold tracking-[-0.015em]">No workspace yet</h2>
      <p className="text-[14px] leading-5 text-muted-foreground">Make one in Otterflo. It becomes {becomes}.</p>
      <div>
        <Button size="lg" onClick={() => window.location.assign("/onboarding")}>
          Make a workspace
        </Button>
      </div>
    </div>
  );
}

/**
 * The third step where a workspace can't be a drive (Windows, Linux): each chosen workspace's
 * folder, as the app suggests it (`folderPlan`) or as picked with Choose…, checked. Done makes
 * each one a workspace folder, then opens the first in the file manager.
 */
function FolderStep({
  account,
  chosen,
  platform,
  onBack,
}: {
  account: DesktopAccount;
  chosen: DesktopWorkspace[];
  platform: DesktopPlatform;
  onBack: () => void;
}) {
  const bridge = useFolderBridge();
  const drives = useDesktopDrives();
  const [picked, setPicked] = useState<Readonly<Record<string, string>>>({});
  const [busy, setBusy] = useState(false);
  const options = { userId: account.userId };
  const driveId = (workspace: DesktopWorkspace) =>
    drives.data?.find((drive) => drive.userId === account.userId && drive.workspace.id === workspace.id)?.id ?? `${account.userId}.${workspace.id}`;
  const plans = useQueries({
    queries: chosen.map((workspace) => ({
      queryKey: desktopKeys.plan(driveId(workspace), picked[workspace.id] ?? null),
      queryFn: () => bridge.folderPlan(workspace.id, picked[workspace.id] ?? null, options),
      staleTime: 10_000,
    })),
  });
  const ready = chosen.length > 0 && plans.every((plan) => plan.data?.check.ok === true);

  const pick = (workspace: DesktopWorkspace, path: string) => setPicked((previous) => ({ ...previous, [workspace.id]: path }));
  const choose = async (workspace: DesktopWorkspace, from: string | null) => {
    try {
      const path = await bridge.chooseFolder(from);
      if (path) pick(workspace, path);
    } catch (error) {
      toast.error(bridgeErrorMessage(error));
    }
  };

  async function finish() {
    setBusy(true);
    try {
      const paths: string[] = [];
      for (const [index, workspace] of chosen.entries()) {
        const path = plans[index]?.data?.path;
        if (!path) continue;
        await bridge.setFolder(workspace.id, path, options);
        paths.push(path);
      }
      if (paths[0]) await bridge.revealInFinder(paths[0]);
      markSwitching();
      const first = chosen[0];
      window.location.assign(first ? `/w/${encodeURIComponent(first.slug)}` : "/");
    } catch (error) {
      setBusy(false);
      toast.error(bridgeErrorMessage(error));
    }
  }

  if (account.workspaces.length === 0) return <NoWorkspace becomes="a folder on this computer" />;

  return (
    <ShortcutScope page className="flex w-full max-w-[680px] flex-col gap-6">
      <div className="flex flex-col gap-1.5">
        <h2 className="text-2xl leading-[30px] font-semibold tracking-[-0.015em]">Your workspaces as folders</h2>
        <p className="text-[14px] leading-5 text-muted-foreground">
          Each one is a real folder on this computer. Documents match Otterflo both ways; repos are cloned by git.
        </p>
      </div>
      <div role="list" aria-label="Folders" className="flex flex-col overflow-clip rounded-lg border border-border bg-background">
        {chosen.map((workspace, index) => {
          const plan = plans[index];
          const check = plan?.data?.check;
          const failed = check !== undefined && !check.ok;
          const suggestion = failed ? plan?.data?.suggestion : null;
          return (
            <div role="listitem" key={workspace.id} className="flex flex-col gap-1.5 border-b border-border px-3 py-2.5 last:border-b-0">
              <div className="flex items-center gap-2.5">
                <WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={24} />
                <span className="w-32 shrink-0 truncate text-sm font-medium">{workspace.name}</span>
                <span className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-sm border border-border bg-sidebar px-2">
                  <FinderFolder size={15} />
                  {plan?.isPending ? (
                    <Spinner className="size-3 text-muted-foreground" />
                  ) : (
                    <span className="truncate font-mono text-xs">{plan?.data?.displayPath}</span>
                  )}
                </span>
                <Button variant="outline" size="sm" disabled={busy} onClick={() => void choose(workspace, plan?.data?.path ?? null)}>
                  Choose…
                </Button>
              </div>
              {failed ? (
                <p role="alert" className="pl-[34px] text-xs text-destructive">
                  {check.clash ? `${check.clash.app}: ${check.clash.line}` : check.message}
                </p>
              ) : null}
              {suggestion ? (
                <button
                  type="button"
                  onClick={() => pick(workspace, suggestion.path)}
                  className="ml-[34px] flex h-[26px] items-center gap-1.5 self-start rounded-sm bg-tint px-[9px] text-xs font-medium text-primary outline-none hover:bg-tint/70"
                >
                  Use <span className="font-mono text-[11.5px]">{suggestion.displayPath}</span> instead
                </button>
              ) : null}
            </div>
          );
        })}
        {chosen.length === 0 ? <p className="px-3 py-3 text-xs text-muted-foreground">Turn on at least one workspace.</p> : null}
      </div>
      <div className="flex items-center justify-between border-t border-border pt-4">
        <Button variant="outline" size="lg" shortcut="mod+[" onClick={onBack}>
          Back
        </Button>
        <Button size="lg" shortcut="mod+enter" disabled={busy || !ready} onClick={() => void finish()}>
          {busy ? <Spinner className="size-3.5" /> : null}
          Open {platform.fileManager}
        </Button>
      </div>
    </ShortcutScope>
  );
}

function Choice({
  checked,
  onSelect,
  icon,
  title,
  badge,
  text,
}: {
  checked: boolean;
  onSelect: () => void;
  icon: typeof CloudIcon;
  title: string;
  badge?: string;
  text: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onSelect}
      className={cn(
        "flex flex-1 items-start gap-3 rounded-lg px-4 py-3.5 text-left outline-none transition-colors",
        checked ? "border-[1.5px] border-primary bg-tint/40" : "border border-border hover:border-border-focus focus-visible:border-border-focus",
      )}
    >
      <span
        aria-hidden
        className={cn("mt-px size-4 shrink-0 rounded-full bg-background", checked ? "border-[4.5px] border-primary" : "border-[1.5px] border-border-focus")}
      />
      <span className="flex min-w-0 flex-col gap-1">
        <span className="flex items-center gap-2 text-sm font-semibold">
          <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="size-[15px]" />
          {title}
          {badge ? <span className="rounded-[4px] bg-tint px-1.5 text-2xs leading-[18px] font-semibold text-primary">{badge}</span> : null}
        </span>
        <span className="text-xs text-muted-foreground">{text}</span>
      </span>
    </button>
  );
}

/** Finder's Locations and Otterflo, every save both ways (D10). */
function Diagram({
  account,
  chosen,
  finderName,
}: {
  account: DesktopAccount;
  chosen: DesktopWorkspace[];
  finderName: (workspace: DesktopWorkspace) => string;
}) {
  const first = chosen[0] ?? account.workspaces[0]!;
  return (
    <div className="flex items-center justify-between rounded-xl border border-border bg-sidebar px-5 py-6">
      <div className="flex w-[250px] shrink-0 flex-col items-center gap-2.5">
        <div className="flex w-[196px] flex-col rounded-lg border border-black/7 bg-[#F2F2F5] p-2 dark:border-white/10 dark:bg-white/5">
          <span className="pl-1.5 text-[10px] leading-[22px] font-semibold text-border-focus">Locations</span>
          {chosen.slice(0, 4).map((workspace, index) => (
            <span key={workspace.id} className={cn("flex h-6 items-center gap-[7px] rounded-[5px] px-1.5 text-xs", index === 0 && "bg-black/6 dark:bg-white/8")}>
              <OtterMark variant="tile" size={13} />
              <span className="truncate">{finderName(workspace)}</span>
            </span>
          ))}
          {chosen.length === 0 ? <span className="px-1.5 text-xs text-muted-foreground">No drives</span> : null}
        </div>
        <div className="flex flex-col items-center gap-0.5">
          <span className="text-sm font-semibold">In Finder</span>
          <span className="max-w-[240px] truncate text-xs text-muted-foreground">
            also at <span className="font-mono">~/Otterflo/{finderName(first)}</span>
          </span>
        </div>
        <div className="flex items-center gap-1.5 pt-1">
          <Chip icon={<HugeiconsIcon icon={LaptopIcon} strokeWidth={1.75} className="size-[13px] text-muted-foreground" />}>Finder</Chip>
          <Chip icon={<ClaudeCodeMark size={13} />}>Claude Code</Chip>
          <Chip icon={<HugeiconsIcon icon={SourceCodeIcon} strokeWidth={1.75} className="size-[13px] text-muted-foreground" />}>Editors</Chip>
        </div>
      </div>
      <div className="flex flex-col items-center gap-1.5">
        <svg aria-hidden width="140" height="40" viewBox="0 0 140 40">
          <path d="M6 13H130M122 6L130 13L122 20" fill="none" stroke="var(--primary)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M134 27H10M18 20L10 27L18 34" fill="none" stroke="var(--border-focus)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="text-xs font-medium text-muted-foreground">Every save, both ways</span>
      </div>
      <div className="flex w-[250px] shrink-0 flex-col items-center gap-2.5">
        <OtterMark variant="tile" size={64} />
        <div className="flex flex-col items-center gap-0.5">
          <span className="text-sm font-semibold">{first.name}</span>
          <span className="text-xs text-muted-foreground">/w/{first.slug}</span>
        </div>
        <div className="flex items-center gap-1.5 pt-1">
          <Chip icon={<HugeiconsIcon icon={UserMultipleIcon} strokeWidth={1.75} className="size-[13px] text-muted-foreground" />}>Teammates</Chip>
          <Chip agent icon={<HugeiconsIcon icon={SparklesIcon} strokeWidth={1.75} className="size-[13px] text-agent" />}>
            Agents
          </Chip>
        </div>
      </div>
    </div>
  );
}

function Chip({ icon, agent = false, children }: { icon: ReactNode; agent?: boolean; children: ReactNode }) {
  return (
    <span
      className={cn(
        "flex h-6 shrink-0 items-center gap-[5px] rounded-sm border pr-2 pl-1.5 text-2xs font-medium",
        agent ? "border-agent/30 bg-agent-tint text-agent-foreground" : "border-border bg-background",
      )}
    >
      {icon}
      {children}
    </span>
  );
}
