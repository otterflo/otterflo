import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import {
  Alert02Icon,
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  HugeiconsIcon,
  ServerStack01Icon,
  Shield01Icon,
  UserGroupIcon,
  UserIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { CARD, ConsentFrame, Footnote, IconTile, StatusCard } from "@/features/agent-connections/consent-frame";
import { meQuery } from "@/lib/api/queries";
import type { WorkspaceSummary } from "@/lib/api/types";
import { isApiError } from "@/lib/http/errors";
import { canManageWorkspace } from "@/features/settings/permissions";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { deviceCodeApi, deviceCodeQuery } from "./api";
import type { DeviceCodeKind, DeviceCodeRequest } from "./types";
import { formatCode, normalizeCode, systemLine, typedCode } from "./words";

/*
 * `<WEB_URL>/runner` (contracts/run-locations.md, "Signing the runner in: a code"): what a server's
 * `otterflo-runner login` and the install script send people to. Signed in, in a browser: the
 * person types or confirms the code the server shows, sees what asked (its name, system, address
 * and time), picks the workspace and "Just me" (their own server, on their own plan) or the
 * workspace (a team server, owners and admins only), names it, and approves or denies. Nothing
 * of the runner's token passes through this page: the server fetches it itself.
 */

/** The route's page: `?code=` as the server's link filled it in. */
export function RunnerCodeRoute() {
  const [code] = useState(() => new URLSearchParams(window.location.search).get("code") ?? undefined);
  return <RunnerCodePage code={code} />;
}

type Step =
  | { kind: "enter"; typed: string; problem: string | null }
  | { kind: "confirm"; code: string }
  | { kind: "done"; name: string; workspace: string; team: boolean }
  | { kind: "denied"; name: string };

export function RunnerCodePage({ code: initial }: { code?: string }) {
  const firstCode = initial ? normalizeCode(initial) : null;
  const [step, setStep] = useState<Step>(() =>
    firstCode ? { kind: "confirm", code: firstCode } : { kind: "enter", typed: initial ? typedCode(initial) : "", problem: initial ? invalidLine : null },
  );
  if (step.kind === "done") return <ApprovedCard name={step.name} workspace={step.workspace} team={step.team} />;
  if (step.kind === "denied") return <DeniedCard name={step.name} />;
  if (step.kind === "enter") return <EnterCode step={step} onChange={setStep} />;
  return (
    <ConfirmCode
      code={step.code}
      onBack={() => setStep({ kind: "enter", typed: formatCode(step.code), problem: null })}
      onApproved={(name, workspace, team) => setStep({ kind: "done", name, workspace, team })}
      onDenied={(name) => setStep({ kind: "denied", name })}
    />
  );
}

const invalidLine = "That isn't a code. Codes are 8 letters, like WDJB-MJHT.";

/** The page's header in each card: the server tile, a title and a line. */
function Header({ title, subtitle, icon = ServerStack01Icon }: { title: ReactNode; subtitle: ReactNode; icon?: IconSvgElement }) {
  return (
    <div className="flex flex-col items-center gap-3.5 text-center">
      <IconTile icon={icon} className="bg-tint text-primary" />
      <div className="flex flex-col items-center gap-1">
        <h1 className="text-lg font-semibold">{title}</h1>
        <p className="text-sm text-muted-foreground">{subtitle}</p>
      </div>
    </div>
  );
}

function EnterCode({ step, onChange }: { step: Extract<Step, { kind: "enter" }>; onChange: (step: Step) => void }) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const code = normalizeCode(step.typed);
    onChange(code ? { kind: "confirm", code } : { ...step, problem: invalidLine });
  };
  return (
    <ConsentFrame note={<Footnote icon={Shield01Icon}>Only enter a code shown on a server you set up yourself just now.</Footnote>}>
      <form onSubmit={submit} className={cn(CARD, "gap-6 px-6 py-7")}>
        <Header title="Connect a server" subtitle="Type the code the server shows, as in WDJB-MJHT." />
        <div className="flex flex-col gap-1.5">
          <Input
            aria-label="Code"
            autoFocus
            autoComplete="off"
            spellCheck={false}
            placeholder="XXXX-XXXX"
            value={step.typed}
            onChange={(event) => onChange({ kind: "enter", typed: typedCode(event.target.value), problem: null })}
            aria-invalid={step.problem ? true : undefined}
            className="h-11 text-center font-mono text-lg tracking-[0.2em] uppercase"
          />
          {step.problem ? <FieldError>{step.problem}</FieldError> : null}
        </div>
        <Button type="submit" size="lg" disabled={step.typed.replace("-", "").length < 8}>
          Continue
        </Button>
      </form>
    </ConsentFrame>
  );
}

/** Which end a code came to: expired, answered already, or too many tries. */
function lookupProblem(error: unknown): { title: string; subtitle: string; icon: IconSvgElement } {
  if (isApiError(error, "rate_limited")) {
    return { title: "Too many codes for now", subtitle: "You tried several codes in a minute. Wait a minute, then enter it again.", icon: Clock01Icon };
  }
  return { title: "This code expired", subtitle: "Codes last 10 minutes and work once. Run the sign-in on the server again for a new one.", icon: Clock01Icon };
}

function ConfirmCode({
  code,
  onBack,
  onApproved,
  onDenied,
}: {
  code: string;
  onBack: () => void;
  onApproved: (name: string, workspace: string, team: boolean) => void;
  onDenied: (name: string) => void;
}) {
  const me = useQuery({ ...meQuery(), retry: false });
  const asked = useQuery(deviceCodeQuery(code));
  if (asked.isPending || me.isPending) return <ConsentFrame busy />;
  if (asked.isError) {
    const problem = lookupProblem(asked.error);
    return <EndCard icon={problem.icon} title={problem.title} subtitle={problem.subtitle} action={<Button variant="outline" onClick={onBack}>Enter another code</Button>} />;
  }
  if (asked.data.status !== "pending") return <UsedCard name={asked.data.name} denied={asked.data.status === "denied"} />;
  return <Approve code={code} request={asked.data} workspaces={me.data?.workspaces ?? []} activeId={me.data?.activeWorkspaceId ?? null} onApproved={onApproved} onDenied={onDenied} />;
}

function Approve({
  code,
  request,
  workspaces,
  activeId,
  onApproved,
  onDenied,
}: {
  code: string;
  request: DeviceCodeRequest;
  workspaces: readonly WorkspaceSummary[];
  activeId: string | null;
  onApproved: (name: string, workspace: string, team: boolean) => void;
  onDenied: (name: string) => void;
}) {
  const [workspaceId, setWorkspaceId] = useState(() => (workspaces.find((one) => one.id === activeId) ?? workspaces[0])?.id ?? "");
  const [kind, setKind] = useState<DeviceCodeKind>("server");
  const [name, setName] = useState(request.name);
  const [busy, setBusy] = useState<"approve" | "deny" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [used, setUsed] = useState(false);
  const workspace = workspaces.find((one) => one.id === workspaceId) ?? null;
  const admin = workspace ? canManageWorkspace(workspace.role) : false;
  const team = kind === "workspace";

  if (used) return <UsedCard name={request.name} denied={false} />;
  if (!workspaces.length) {
    return <EndCard icon={UserGroupIcon} title="Join a workspace first" subtitle="A server connects to one of your workspaces. Make one, or ask to be invited, then run the sign-in again." />;
  }

  const answer = async (approve: boolean) => {
    setBusy(approve ? "approve" : "deny");
    setProblem(null);
    try {
      if (approve) {
        await deviceCodeApi.approve(code, { workspaceId, kind, name: name.trim() });
        onApproved(name.trim(), workspace?.name ?? "the workspace", team);
      } else {
        await deviceCodeApi.deny(code);
        onDenied(request.name);
      }
    } catch (error) {
      if (isApiError(error, "conflict") && !approve) setUsed(true);
      else if (isApiError(error, "conflict") && /answered/.test(error.message)) setUsed(true);
      else setProblem(error instanceof Error && error.message ? error.message : "Couldn't answer the code. Try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <ConsentFrame note={<Footnote icon={Shield01Icon}>Only approve a code shown on a server you set up yourself just now.</Footnote>}>
      <section className={cn(CARD, "gap-5 px-6 py-6")}>
        <Header title={`Connect ${request.name}?`} subtitle={<span className="font-mono tracking-[0.12em]">{formatCode(code)}</span>} />
        <dl aria-label="What asked" className="grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 gap-y-1.5 rounded-lg border border-border bg-background px-3.5 py-3 text-sm">
          <dt className="text-muted-foreground">System</dt>
          <dd className="truncate">{systemLine(request)}</dd>
          <dt className="text-muted-foreground">From</dt>
          <dd className="truncate font-mono text-xs leading-5">{request.askedFrom ?? "Unknown address"}</dd>
          <dt className="text-muted-foreground">Asked</dt>
          <dd className="truncate">{new Date(request.askedAt).toLocaleString(undefined, { hour: "numeric", minute: "2-digit", month: "short", day: "numeric" })}</dd>
        </dl>
        {workspaces.length > 1 ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">Workspace</span>
            <Select value={workspaceId} items={Object.fromEntries(workspaces.map((one) => [one.id, one.name]))} onValueChange={(next) => next && setWorkspaceId(String(next))}>
              <SelectTrigger aria-label="Workspace" className="w-full">
                <SelectValue>
                  {() =>
                    workspace ? (
                      <span className="flex min-w-0 items-center gap-2">
                        <WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={16} />
                        <span className="truncate">{workspace.name}</span>
                      </span>
                    ) : null
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {workspaces.map((one) => (
                  <SelectItem key={one.id} value={one.id}>
                    <span className="flex min-w-0 items-center gap-2">
                      <WorkspaceAvatar name={one.name} logo={one.logo} color={one.color} size={16} />
                      <span className="truncate">{one.name}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
        <div role="radiogroup" aria-label="Who it runs for" className="flex flex-col gap-2">
          <KindOption
            icon={UserIcon}
            selected={!team}
            onSelect={() => setKind("server")}
            title="Just me"
            detail="Runs I start, on my own Claude or ChatGPT plan."
          />
          <KindOption
            icon={UserGroupIcon}
            selected={team}
            disabled={!admin}
            onSelect={() => setKind("workspace")}
            title={workspace?.name ?? "The workspace"}
            detail={admin ? "A team server: routines and teammates' runs, on this server's own API keys." : "Only owners and admins can add a team server."}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="runner-name" className="text-xs font-medium text-muted-foreground">
            Name
          </label>
          <Input id="runner-name" value={name} maxLength={60} onChange={(event) => setName(event.target.value)} aria-invalid={!name.trim() || undefined} />
        </div>
        {problem ? (
          <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
            <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span>{problem}</span>
          </p>
        ) : null}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" size="lg" loading={busy === "deny"} disabled={busy !== null} onClick={() => void answer(false)}>
            Deny
          </Button>
          <Button size="lg" loading={busy === "approve"} disabled={busy !== null || !name.trim() || !workspaceId} onClick={() => void answer(true)}>
            Approve
          </Button>
        </div>
      </section>
    </ConsentFrame>
  );
}

function KindOption({
  icon,
  title,
  detail,
  selected,
  disabled = false,
  onSelect,
}: {
  icon: IconSvgElement;
  title: string;
  detail: string;
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-disabled={disabled || undefined}
      onClick={() => !disabled && onSelect()}
      className={cn(
        "flex items-start gap-3 rounded-lg border px-3.5 py-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/40",
        disabled ? "cursor-not-allowed border-border opacity-60" : selected ? "border-primary bg-tint/60" : "border-border hover:bg-accent/50",
      )}
    >
      <span aria-hidden className={cn("mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md", selected && !disabled ? "bg-primary text-primary-foreground" : "bg-muted text-foreground")}>
        <HugeiconsIcon icon={icon} strokeWidth={1.75} className="size-4" />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-medium text-foreground">{title}</span>
        <span className="text-xs text-muted-foreground">{detail}</span>
      </span>
    </button>
  );
}

function EndCard({ icon, title, subtitle, action }: { icon: IconSvgElement; title: string; subtitle: string; action?: ReactNode }) {
  return (
    <ConsentFrame>
      <StatusCard icon={<IconTile icon={icon} className="bg-muted text-foreground" />} title={title} subtitle={subtitle} footnote={action} />
    </ConsentFrame>
  );
}

function ApprovedCard({ name, workspace, team }: { name: string; workspace: string; team: boolean }) {
  return (
    <ConsentFrame>
      <StatusCard
        icon={<IconTile icon={CheckmarkCircle02Icon} className="bg-success/10 text-success" />}
        title={`${name} is connected`}
        subtitle={team ? `It's a team server in ${workspace}. It signs in within a few seconds.` : `It's your own server in ${workspace}. It signs in within a few seconds.`}
        footnote={<Footnote icon={Shield01Icon}>You can close this tab. The server keeps its token; this page never saw it.</Footnote>}
      />
    </ConsentFrame>
  );
}

function DeniedCard({ name }: { name: string }) {
  return (
    <ConsentFrame>
      <StatusCard
        icon={<IconTile icon={CancelCircleIcon} className="bg-muted text-foreground" />}
        title="Denied"
        subtitle={`${name} wasn't connected. If that was a mistake, run the sign-in on the server again.`}
      />
    </ConsentFrame>
  );
}

function UsedCard({ name, denied }: { name: string; denied: boolean }) {
  return (
    <ConsentFrame>
      <StatusCard
        icon={<IconTile icon={denied ? CancelCircleIcon : CheckmarkCircle02Icon} className="bg-muted text-foreground" />}
        title="This code was used already"
        subtitle={denied ? `Someone denied ${name} with it. Run the sign-in on the server again for a new code.` : `${name} was approved with it. A code works once.`}
      />
    </ConsentFrame>
  );
}
