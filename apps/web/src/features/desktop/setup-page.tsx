import { useQueries, useQuery } from "@tanstack/react-query";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AgentAvatar } from "@otterflo/ui/components/agent-avatar";
import { Badge } from "@otterflo/ui/components/badge";
import { toast } from "@otterflo/ui/components/sonner";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { OtterAppIcon } from "@otterflo/ui/components/otter-app-icon";
import { OtterLockup } from "@otterflo/ui/components/otter-lockup";
import { RadioCard, RadioGroup } from "@otterflo/ui/components/radio-group";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Switch } from "@otterflo/ui/components/switch";
import {
  Add01Icon,
  CloudIcon,
  HugeiconsIcon,
  LaptopIcon,
  Tick02Icon,
} from "@otterflo/ui/lib/icons";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { cn } from "@otterflo/ui/lib/utils";
import { ChosenMark } from "@/features/settings/settings-page";
import { teamsQuery } from "@/lib/api/queries";
import { roleLabel } from "@/lib/api/use-workspace";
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
        <aside className="flex w-[min(440px,40%)] shrink-0 flex-col gap-7 overflow-y-auto border-r border-border bg-sidebar px-9 py-10">
          {/* The logo with its word drawn, never the logo beside typed text. */}
          <OtterLockup height={36} />
          <div className="flex flex-col gap-1.5 pt-1">
            <h1 className="text-[22px] leading-7 font-semibold tracking-[-0.015em]">Set up this computer</h1>
            <p className="text-sm leading-5 text-muted-foreground">Three steps. You can change all of them later.</p>
          </div>
          <Step number={1} done={signedIn} current={!signedIn} title="Sign in to Otterflo">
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
        {/* `my-auto` and not `justify-center`: in a small window the step is higher than its place, and scrolls from its title. */}
        <main className="flex min-w-0 flex-1 flex-col items-center overflow-y-auto px-10 py-8 *:my-auto *:shrink-0">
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
    <section className={cn("flex gap-3", muted && "faded")} aria-current={current ? "step" : undefined}>
      <span
        aria-hidden
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
          done ? "bg-tag-green text-tag-green-foreground" : current ? "bg-primary text-primary-foreground" : "border border-border-focus text-muted-foreground",
        )}
      >
        {done ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.5} className="size-[13px]" /> : number}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2.5 pt-0.5">
        <h2 className="text-[15px] leading-[22px] font-semibold">{title}</h2>
        {children}
      </div>
    </section>
  );
}

function AccountCard({ account, onSwitch }: { account: DesktopAccount; onSwitch: () => void }) {
  return (
    <div className="flex items-center gap-2.5 rounded-lg border border-line-raised bg-card px-3 py-2.5">
      <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-full bg-face text-xs font-semibold text-face-foreground">
        {accountInitials(account)}
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{account.name || account.email}</span>
        <span className="truncate text-xs text-muted-foreground">{account.email}</span>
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
    <div className="flex flex-col overflow-clip rounded-lg border border-line-raised bg-card">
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
        <p className="text-[15px] leading-[22px] text-muted-foreground">
          Your browser opens to sign in, then brings you back here. Each workspace then becomes {drives ? "a drive in Finder" : "a folder on this computer"}.
        </p>
      </div>
      <div className="flex items-center gap-3">
        <Button size="lg" shortcut="mod+enter" loading={waiting} onClick={onSignIn}>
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
  // A member's drive holds General and the folders they're in; the API names every one to everybody.
  const ownOnly = first?.role === "member";
  const sortedTeams = useMemo(
    () => (teams.data ?? []).filter((team) => !ownOnly || team.isGeneral || team.isMember).sort((a, b) => Number(b.isGeneral) - Number(a.isGeneral)),
    [teams.data, ownOnly],
  );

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
        <p className="text-[15px] leading-[22px] text-muted-foreground">Each one shows in Finder under Locations. Files match Otterflo, both ways.</p>
      </div>
      <RadioGroup
        aria-label="Keep files on this computer?"
        value={keep ? "keep" : "online"}
        onValueChange={(value) => setKeep(value === "keep")}
        className="flex flex-wrap gap-2.5"
      >
        <Choice
          value="online"
          icon={CloudIcon}
          title="Online-only until opened"
          badge="Default"
          text="Almost no space used. A file downloads when you open it."
        />
        <Choice value="keep" icon={LaptopIcon} title="Keep on this Mac" text="Everything downloaded. Works offline." />
      </RadioGroup>
      <Diagram account={account} chosen={chosen} finderName={finderName} />
      {first ? (
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold">Team folders in the {first.name} drive</span>
            {sortedTeams.length ? <span className="text-xs text-muted-foreground">All {sortedTeams.length}</span> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {sortedTeams.map((team) => (
              <span key={team.id} className="flex h-8 max-w-full items-center gap-2 rounded-md border border-line-raised bg-card pr-3 pl-2 text-sm font-medium">
                <TeamFolderSquare team={team} size={18} />
                <span className="truncate">{team.name}</span>
              </span>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{ownOnly ? "Every team folder you’re in syncs" : "Every team folder syncs"}, and new ones appear too.</p>
        </div>
      ) : null}
      <div className="flex items-center justify-between border-t border-border pt-4">
        <Button variant="outline" size="lg" shortcut="mod+[" onClick={onBack}>
          Back
        </Button>
        <Button size="lg" shortcut="mod+enter" loading={busy} disabled={chosen.length === 0} onClick={() => void finish()}>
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
      <p className="text-[15px] leading-[22px] text-muted-foreground">Make one in Otterflo. It becomes {becomes}.</p>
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
        <p className="text-[15px] leading-[22px] text-muted-foreground">
          Each one is a real folder on this computer. Documents match Otterflo both ways; repos are cloned by git.
        </p>
      </div>
      <div role="list" aria-label="Folders" className="flex flex-col overflow-clip rounded-lg border border-line-raised bg-card">
        {chosen.map((workspace, index) => {
          const plan = plans[index];
          const check = plan?.data?.check;
          const failed = check !== undefined && !check.ok;
          const suggestion = failed ? plan?.data?.suggestion : null;
          return (
            <div role="listitem" key={workspace.id} className="flex flex-col gap-1.5 border-b border-border px-3 py-2.5 last:border-b-0">
              <div className="flex items-center gap-2.5">
                <WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={24} />
                <span {...CUT} onPointerEnter={showCutText} className="w-32 shrink-0 truncate text-sm font-medium">
                  {workspace.name}
                </span>
                <span className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md border border-line-raised bg-muted px-2">
                  <FinderFolder size={15} />
                  {plan?.isPending ? (
                    <Spinner variant="current" className="size-3 text-muted-foreground" />
                  ) : (
                    <span {...CUT} onPointerEnter={showCutText} className="truncate text-xs">
                      {plan?.data?.displayPath}
                    </span>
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
                <Button variant="outline" size="sm" className="ml-[34px] max-w-[calc(100%-34px)] self-start" onClick={() => pick(workspace, suggestion.path)}>
                  <span className="truncate">Use {suggestion.displayPath} instead</span>
                </Button>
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
        <Button size="lg" shortcut="mod+enter" loading={busy} disabled={!ready} onClick={() => void finish()}>
          Open {platform.fileManager}
        </Button>
      </div>
    </ShortcutScope>
  );
}

function Choice({ value, icon, title, badge, text }: { value: string; icon: typeof CloudIcon; title: string; badge?: string; text: string }) {
  return (
    <RadioCard value={value} className="flex-[1_1_260px] gap-1 bg-card px-4 py-3.5">
      <span className="flex min-h-5 items-center gap-2 text-sm font-semibold">
        <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0" />
        {title}
        {badge ? <Badge variant="secondary">{badge}</Badge> : null}
        <ChosenMark className="ml-auto" />
      </span>
      <span className="pl-6 text-xs text-muted-foreground">{text}</span>
    </RadioCard>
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
    <div className="flex items-center justify-between gap-2 rounded-xl border border-line-raised bg-muted px-5 py-6">
      <div className="flex w-[252px] min-w-0 flex-col items-center gap-2.5">
        <div className="flex w-[196px] max-w-full flex-col rounded-lg border border-line-raised bg-card p-2">
          <span className="pl-1.5 text-[10px] leading-[22px] font-semibold text-muted-foreground">Locations</span>
          {chosen.slice(0, 4).map((workspace, index) => (
            <span key={workspace.id} className={cn("flex h-6 items-center gap-[7px] rounded-[5px] px-1.5 text-xs", index === 0 && "bg-selected")}>
              <OtterAppIcon size={15} />
              <span className="truncate">{finderName(workspace)}</span>
            </span>
          ))}
          {chosen.length === 0 ? <span className="px-1.5 text-xs text-muted-foreground">No drives</span> : null}
        </div>
        <div className="flex max-w-full flex-col items-center gap-0.5">
          <span className="text-sm font-semibold">In Finder</span>
          <span className="max-w-full truncate text-xs text-muted-foreground">
            also at ~/Otterflo/{finderName(first)}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-1 pt-1">
          <Chip icon={<ColorIcon name="computer" size={14} />}>Finder</Chip>
          <Chip icon={<ClaudeCodeMark size={13} />}>Claude Code</Chip>
          <Chip icon={<ColorIcon name="code" size={14} />}>Editors</Chip>
        </div>
      </div>
      <div className="flex w-[116px] min-w-0 flex-col items-center gap-1.5">
        <svg aria-hidden viewBox="0 0 140 40" className="w-full">
          <path d="M6 13H130M122 6L130 13L122 20" fill="none" stroke="var(--primary)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M134 27H10M18 20L10 27L18 34" fill="none" stroke="var(--line-number)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="text-center text-xs font-medium text-muted-foreground">Every save, both ways</span>
      </div>
      <div className="flex w-[252px] min-w-0 flex-col items-center gap-2.5">
        <OtterAppIcon size={64} />
        <div className="flex max-w-full flex-col items-center gap-0.5">
          <span className="max-w-full truncate text-sm font-semibold">{first.name}</span>
          <span className="max-w-full truncate text-xs text-muted-foreground">/w/{first.slug}</span>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-1 pt-1">
          <Chip icon={<ColorIcon name="people" size={14} />}>Teammates</Chip>
          <Chip icon={<AgentAvatar size={14} />}>Agents</Chip>
        </div>
      </div>
    </div>
  );
}

function Chip({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="flex h-6 shrink-0 items-center gap-[5px] rounded-sm border border-line-raised bg-card pr-2 pl-1.5 text-2xs font-medium">
      {icon}
      {children}
    </span>
  );
}
