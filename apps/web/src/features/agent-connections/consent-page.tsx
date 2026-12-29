import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { OtterAppIcon } from "@otterflo/ui/components/otter-app-icon";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import {
  AlertCircleIcon,
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  HugeiconsIcon,
  PlugSocketIcon,
  Shield01Icon,
  StopWatchIcon,
  Tick02Icon,
  Unlink01Icon,
  UserBlock01Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { isFramed } from "@/features/auth/desktop-link";
import { SHEET_BUTTON, SHEET_FIELD, SHEET_PADDING } from "@/features/auth/guest-frame";
import { FormAlert } from "@/features/auth/sign-in";
import { PersonAvatar } from "@/features/settings/settings-page";
import { AgentLogo } from "@/lib/agents/agent-logo";
import { meQuery, queryKeys, useSignOut } from "@/lib/api/queries";
import type { Me } from "@/lib/api/types";
import { isApiError } from "@/lib/http/errors";
import { failureText } from "@/lib/http/failure-text";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { allowConsent, consentInfoQuery, denyConsent } from "./api";
import { CARD, ConsentFrame, Footnote, IconTile, SignInCard, StatusCard } from "./consent-frame";
import { consentFailure, oauthNext, readSignedQuery, signedQueryExpired } from "./consent-link";
import { cleanDevice, sourceLine } from "./labels";
import type { ConsentInfo, ConsentWorkspace } from "./types";

/*
 * `<WEB_URL>/authorize`, the consent page (contracts/agents-anywhere.md, "The consent page"): an
 * agent signing in to Otterflo's MCP server lands here, as Better Auth's login page and its consent
 * page. A signed-out person signs in first, on this page. Allow makes the connection and hands the
 * browser back to the agent; Cancel sends it back with `access_denied`. Nothing leaves the page
 * without a click.
 */

export function AgentConsentPage() {
  // Read once from the address bar as it is: Better Auth checks the signature on the exact query.
  const [query] = useState(() => readSignedQuery(window.location.search));
  const [framed] = useState(() => isFramed());
  if (!query || framed) return <InvalidLink />;
  if (signedQueryExpired(query)) return <ExpiredLink />;
  return <Consent query={query} />;
}

type Step =
  | { kind: "ask" }
  | { kind: "done"; agent: string; workspace: string | null; url: string }
  /** `told`: Better Auth took the Cancel and the agent heard `access_denied`. */
  | { kind: "canceled"; agent: string | null; told: boolean }
  | { kind: "expired" };

function Consent({ query }: { query: string }) {
  const queryClient = useQueryClient();
  const me = useQuery({ ...meQuery(), retry: false });
  const info = useQuery({ ...consentInfoQuery(query), enabled: me.isSuccess });
  const [step, setStep] = useState<Step>({ kind: "ask" });
  // Signed out since `me` loaded (another tab): back to the sign-in card.
  const signedOut = isApiError(info.error, "unauthorized");
  useEffect(() => {
    if (signedOut) void queryClient.invalidateQueries({ queryKey: queryKeys.me });
  }, [queryClient, signedOut]);

  if (step.kind === "expired") return <ExpiredLink />;
  if (step.kind === "canceled") {
    return (
      <ConsentFrame>
        <StatusCard
          icon={<IconTile icon={CancelCircleIcon} className="bg-muted text-foreground" />}
          title="Canceled."
          subtitle={
            `${step.agent ? `${step.agent} wasn't connected.` : "Nothing was connected."} ` +
            (step.told ? "You can close this tab." : `Stop the sign-in in ${step.agent ?? "your agent"}, then close this tab.`)
          }
        />
      </ConsentFrame>
    );
  }
  if (step.kind === "done") return <DoneCard step={step} />;

  if (me.isPending) return <ConsentFrame busy />;
  if (me.isError) {
    if (isApiError(me.error, "unauthorized")) {
      return (
        <ConsentFrame>
          <SignInCard back={`/authorize?${query}`} onSignedIn={() => void queryClient.invalidateQueries({ queryKey: queryKeys.me })} />
        </ConsentFrame>
      );
    }
    return <RetryCard error={me.error} onRetry={() => void me.refetch()} />;
  }

  if (info.isPending) return <ConsentFrame busy />;
  if (info.isError) {
    if (signedOut) return <ConsentFrame busy />;
    if (isApiError(info.error, "forbidden")) return <RefusedCard query={query} me={me.data} message={info.error.message} onStep={setStep} />;
    if (isApiError(info.error, "invalid")) return <InvalidLink />;
    return <RetryCard error={info.error} onRetry={() => void info.refetch()} />;
  }

  return <AskCard query={query} me={me.data} info={info.data} onStep={setStep} />;
}

function AskCard({ query, me, info, onStep }: { query: string; me: Me; info: ConsentInfo; onStep: (step: Step) => void }) {
  const queryClient = useQueryClient();
  const signOut = useSignOut();
  const { client } = info;
  const source = sourceLine(client);
  const fixedDevice = client.kind === "app" ? client.madeByAppOn : info.device;
  const [workspaceId, setWorkspaceId] = useState<string | null>(info.workspace?.id ?? info.workspaces[0]?.id ?? null);
  const [device, setDevice] = useState("");
  const [errors, setErrors] = useState<{ device?: string; form?: string }>({});
  const workspace = info.workspace ?? info.workspaces.find((each) => each.id === workspaceId) ?? null;
  const summary = me.workspaces.find((each) => each.id === workspace?.id);

  const allow = useMutation({
    mutationFn: (input: { workspaceId?: string; device?: string }) => allowConsent({ oauthQuery: query, ...input }, window.location.origin),
    onSuccess: (answer) => {
      const next = oauthNext(answer, window.location.origin);
      if (next?.kind !== "leave") return setErrors({ form: "Something went wrong. Start again from your agent." });
      onStep({ kind: "done", agent: client.name, workspace: workspace?.name ?? null, url: next.url });
      window.location.assign(next.url);
    },
    onError: (failed) => {
      const failure = consentFailure(failed);
      if (failure.kind === "expired") onStep({ kind: "expired" });
      else if (failure.kind === "signed-out") void queryClient.invalidateQueries({ queryKey: queryKeys.me });
      else setErrors({ form: failure.message });
    },
  });

  const cancel = useMutation({
    mutationFn: () => denyConsent(query),
    onSettled: (answer) => {
      const next = oauthNext(answer, window.location.origin);
      onStep({ kind: "canceled", agent: client.name, told: next?.kind === "leave" });
      if (next?.kind === "leave") window.location.assign(next.url);
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (allow.isPending || cancel.isPending) return;
    const next: typeof errors = {};
    let named: string | undefined;
    if (!fixedDevice) {
      const cleaned = cleanDevice(device);
      if (!cleaned) next.device = device.trim() ? "Name this computer in 1 to 64 characters." : "Say which computer this is.";
      else named = cleaned;
    }
    if (!workspace) next.form = "Pick the workspace this agent works in.";
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    allow.mutate({ workspaceId: info.workspace ? undefined : workspace!.id, device: named });
  }

  const busy = allow.isPending || cancel.isPending;
  const workspaceName = workspace?.name ?? "the workspace";

  return (
    <ConsentFrame
      note={
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <HugeiconsIcon icon={Shield01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
          <p>Disconnect it any time in Settings › API keys and agents.</p>
        </div>
      }
    >
      <form noValidate onSubmit={submit} aria-labelledby="consent-title" className={cn(CARD, SHEET_PADDING, "gap-5")}>
        <div aria-hidden className="flex items-center justify-center gap-3.5">
          <AgentLogo agent={client.agent} size={44} className="rounded-xl" />
          <svg width="64" height="12" viewBox="0 0 64 12" className="shrink-0 text-line-number">
            <path
              d="M2 6H58M53 1.5L58 6L53 10.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray="3 3"
            />
          </svg>
          {workspace ? (
            <WorkspaceAvatar name={workspace.name} logo={summary?.logo} color={summary?.color} size={32} className="size-11 rounded-xl text-lg leading-5" />
          ) : (
            <OtterAppIcon size={44} />
          )}
        </div>

        <div className="flex flex-col items-center gap-2 text-center">
          <h1 id="consent-title" className="text-xl leading-[26px] font-semibold tracking-[-0.01em] [overflow-wrap:anywhere]">
            {client.name} wants to work in Otterflo as you
          </h1>
          <SourceLine source={source} />
        </div>

        <div className="flex flex-col overflow-clip rounded-[10px] border border-border">
          <div className="flex min-h-14 shrink-0 items-center gap-3 border-b border-border px-3.5 py-2">
            <PersonAvatar name={me.user.name || me.user.email} image={me.user.image} />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-semibold">{me.user.name || me.user.email}</span>
              <span className="truncate text-xs text-muted-foreground" title={me.user.email}>{me.user.email}</span>
            </div>
            <button
              type="button"
              disabled={signOut.isPending || busy}
              onClick={() => signOut.mutate()}
              className="shrink-0 text-xs font-medium text-link outline-none hover:underline focus-visible:underline disabled:opacity-50"
            >
              Not you?<span className="max-sm:sr-only"> Use another account</span>
            </button>
          </div>
          <WorkspaceRow info={info} me={me} value={workspaceId} onChange={setWorkspaceId} disabled={busy} />
          <DeviceRow
            fixed={fixedDevice}
            fromApp={client.kind === "app"}
            value={device}
            suggestions={info.deviceSuggestions}
            error={errors.device}
            disabled={busy}
            onChange={(value) => {
              setDevice(value);
              if (errors.device) setErrors((previous) => ({ ...previous, device: undefined }));
            }}
          />
        </div>

        <ul aria-label="What it can do" className="flex flex-col gap-2 px-0.5">
          {[
            `Read and change what you can open in ${workspaceName}, as your agent rules allow`,
            "Use your plugins, asking you first where your rules say",
            "Ask you in your agent or your Inbox before anything your rules say to ask",
          ].map((line) => (
            <li key={line} className="flex items-start gap-2.5 text-sm leading-5">
              <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span>{line}</span>
            </li>
          ))}
        </ul>

        <FormAlert message={errors.form} />

        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            size="page"
            shortcut="escape"
            className={cn(SHEET_BUTTON, "flex-1")}
            disabled={allow.isPending}
            loading={cancel.isPending}
            onClick={() => cancel.mutate()}
          >
            Cancel
          </Button>
          <Button type="submit" size="page" shortcut="mod+enter" className={cn(SHEET_BUTTON, "flex-1")} disabled={cancel.isPending} loading={allow.isPending}>
            Allow
          </Button>
        </div>
      </form>
    </ConsentFrame>
  );
}

/** Where the client comes from: a check for the app's own, else its claim and a caution. */
function SourceLine({ source }: { source: ReturnType<typeof sourceLine> }) {
  if (source.trusted) {
    return (
      <div className="flex flex-col items-center gap-0.5">
        <p className="flex items-center gap-1.5 text-sm text-success">
          <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0" />
          <span className="[overflow-wrap:anywhere]">{source.text}</span>
        </p>
        {source.returnsTo ? <p className="text-xs text-muted-foreground">Returns to {source.returnsTo}</p> : null}
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center gap-1">
      <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{source.text}</p>
      {source.returnsTo ? <p className="text-xs text-muted-foreground">Returns to {source.returnsTo}</p> : null}
      <p className="flex items-center gap-1.5 text-xs font-medium text-foreground">
        <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
        Only continue if you just started this.
      </p>
    </div>
  );
}

/** The workspace the address names, or a pick of the person's for `/mcp`, the last active first. */
function WorkspaceRow({
  info,
  me,
  value,
  onChange,
  disabled,
}: {
  info: ConsentInfo;
  me: Me;
  value: string | null;
  onChange: (id: string) => void;
  disabled: boolean;
}) {
  const avatar = (workspace: ConsentWorkspace, size: 20 | 28) => {
    const summary = me.workspaces.find((each) => each.id === workspace.id);
    return <WorkspaceAvatar name={workspace.name} logo={summary?.logo} color={summary?.color} size={size} />;
  };
  if (info.workspace) {
    return (
      <div className="flex min-h-14 shrink-0 items-center gap-3 border-b border-border px-3.5 py-2">
        {avatar(info.workspace, 28)}
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-semibold">{info.workspace.name}</span>
          <span className="text-xs text-muted-foreground">Workspace</span>
        </div>
      </div>
    );
  }
  const items = Object.fromEntries(info.workspaces.map((workspace) => [workspace.id, workspace.name]));
  const selected = info.workspaces.find((workspace) => workspace.id === value);
  return (
    <div className="flex min-h-14 shrink-0 items-center gap-3 border-b border-border px-3.5 py-2">
      {selected ? avatar(selected, 28) : null}
      <span id="consent-workspace-label" className="shrink-0 text-sm font-semibold">
        Workspace
      </span>
      <Select value={value} onValueChange={(next) => next && onChange(next as string)} items={items} disabled={disabled}>
        <SelectTrigger aria-labelledby="consent-workspace-label" className="ml-auto w-56 min-w-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {info.workspaces.map((workspace) => (
            <SelectItem key={workspace.id} value={workspace.id}>
              {avatar(workspace, 20)}
              {workspace.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** The device: the app's, or one named before; otherwise "Which computer is this?", asked once. */
function DeviceRow({
  fixed,
  fromApp,
  value,
  suggestions,
  error,
  disabled,
  onChange,
}: {
  fixed: string | null;
  fromApp: boolean;
  value: string;
  suggestions: string[];
  error?: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const icon = (
    <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted">
      <ColorIcon name="computer" />
    </span>
  );
  if (fixed) {
    return (
      <div className="flex min-h-14 shrink-0 items-center gap-3 px-3.5 py-2">
        {icon}
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-semibold">{fixed}</span>
          <span className="text-xs text-muted-foreground">{fromApp ? "Otterflo desktop app" : "This computer"}</span>
        </div>
      </div>
    );
  }
  const offered = suggestions.filter((suggestion) => suggestion !== value.trim()).slice(0, 3);
  return (
    <div className="flex flex-col gap-2 px-3.5 py-3">
      <label htmlFor="consent-device" className="flex items-center gap-3 text-sm font-semibold">
        {icon}
        Which computer is this?
      </label>
      <Input
        id="consent-device"
        autoFocus
        autoComplete="off"
        maxLength={64}
        placeholder="Work laptop"
        value={value}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby="consent-device-hint"
        onChange={(event) => onChange(event.target.value)}
        className={SHEET_FIELD}
      />
      <FieldError>{error}</FieldError>
      {offered.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {offered.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              disabled={disabled}
              onClick={() => onChange(suggestion)}
              className="flex h-6 max-w-full items-center gap-1 rounded-full border border-border px-2.5 text-xs font-medium outline-none hover:bg-accent focus-visible:border-border-focus disabled:opacity-50"
            >
              <span className="truncate">{suggestion}</span>
            </button>
          ))}
        </div>
      ) : null}
      <p id="consent-device-hint" className="text-xs text-muted-foreground">
        Settings lists the agent by this name.
      </p>
    </div>
  );
}

/** After Allow: the browser is going back to the agent with its code. */
function DoneCard({ step }: { step: Extract<Step, { kind: "done" }> }) {
  return (
    <ConsentFrame>
      <StatusCard
        icon={
          <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-tag-green text-success">
            <HugeiconsIcon icon={PlugSocketIcon} strokeWidth={1.6} className="size-5.5" />
          </span>
        }
        title={step.workspace ? `${step.agent} is connected to ${step.workspace}.` : `${step.agent} is connected.`}
        subtitle={`You can go back to ${step.agent}. You can close this tab.`}
        footnote={
          <div className="flex items-center gap-2 text-xs">
            <span role="status" className="text-muted-foreground">
              Handing the sign-in back to {step.agent}…
            </span>
            <button
              type="button"
              onClick={() => window.location.assign(step.url)}
              className="font-medium text-link outline-none hover:underline focus-visible:underline"
            >
              Didn’t go back? Try again
            </button>
          </div>
        }
      />
    </ConsentFrame>
  );
}

/**
 * Not a member, or an app-made client of someone else's: say so, and offer another account, or
 * ending the sign-in so the agent hears `access_denied` instead of waiting.
 */
function RefusedCard({ query, me, message, onStep }: { query: string; me: Me; message: string; onStep: (step: Step) => void }) {
  const signOut = useSignOut();
  const cancel = useMutation({
    mutationFn: () => denyConsent(query),
    onSettled: (answer) => {
      const next = oauthNext(answer, window.location.origin);
      onStep({ kind: "canceled", agent: null, told: next?.kind === "leave" });
      if (next?.kind === "leave") window.location.assign(next.url);
    },
  });
  return (
    <ConsentFrame>
      <StatusCard
        icon={<IconTile icon={UserBlock01Icon} className="bg-tag-red text-destructive" />}
        title={message}
        subtitle={`You're signed in as ${me.user.email}.`}
        footnote={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={cancel.isPending} loading={signOut.isPending} onClick={() => signOut.mutate()}>
              Use another account
            </Button>
            <Button variant="ghost" size="sm" disabled={signOut.isPending} loading={cancel.isPending} onClick={() => cancel.mutate()}>
              Cancel the sign-in
            </Button>
          </div>
        }
      />
    </ConsentFrame>
  );
}

function InvalidLink() {
  return (
    <ConsentFrame>
      <StatusCard
        icon={<IconTile icon={Unlink01Icon} className="bg-muted text-foreground" />}
        title="This sign-in link isn't valid."
        subtitle="Start again from your agent."
        footnote={<Footnote icon={PlugSocketIcon}>In your agent, sign in to Otterflo again.</Footnote>}
      />
    </ConsentFrame>
  );
}

function ExpiredLink() {
  return (
    <ConsentFrame>
      <StatusCard
        icon={<IconTile icon={StopWatchIcon} className="bg-muted text-foreground" />}
        title="This sign-in link expired."
        subtitle="Start again from your agent."
        footnote={<Footnote icon={PlugSocketIcon}>In your agent, sign in to Otterflo again.</Footnote>}
      />
    </ConsentFrame>
  );
}

function RetryCard({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <ConsentFrame>
      <div className={cn(CARD, "gap-4 p-6")}>
        <FormAlert message={failureText(error, "Something went wrong. Try again.")} />
        <Button variant="outline" size="page" className={SHEET_BUTTON} onClick={onRetry}>
          Try again
        </Button>
      </div>
    </ConsentFrame>
  );
}
