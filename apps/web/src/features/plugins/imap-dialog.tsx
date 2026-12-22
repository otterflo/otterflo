import { useId, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@otterflo/ui/components/dialog";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import {
  Cancel01Icon,
  HugeiconsIcon,
  InformationCircleIcon,
  Loading03Icon,
  LockIcon,
  MagicWand01Icon,
  PlayIcon,
  SentIcon,
  Tick02Icon,
  UserIcon,
  ViewIcon,
  ViewOffSlashIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { timeAgo } from "@/features/chats/format";
import { AccountNameField, chosenName, nameError } from "./account-name";
import { defaultNameQuery, pluginsApi, useRefreshAfterConnect } from "./api";
import { ConnectedView } from "./connect-dialog";
import {
  applyLookup,
  checksFromError,
  checkTitle,
  DEFAULT_PORTS,
  emptyImapDraft,
  guessSmtpHost,
  imapBody,
  imapProblems,
  lookupDomain,
  lookupLine,
  insteadName,
  SECURITY_LABELS,
  sendingLine,
  UNTESTED,
  verdict,
  type ImapDraft,
} from "./imap";
import { ProviderTile } from "./provider-tile";
import { TeamChip, toggleEntry, UsedByMenu, useUsedByChoices } from "./used-by";
import type { Account, MailCheck, MailCheckResult, MailLookup, MailSecurity, OwnerChoice } from "./types";

/*
 * Connect IMAP email (W123): whose mailbox, its address and app password, its servers (looked up
 * from the address: Otterflo Cloud's list on a linked server, this server's own otherwise), the
 * three-step test (signed in, found the inbox, can send), then Connect. On a self-hosted server it
 * runs on Otterflo's own mail client; on hosted Otterflo through Otterflo Cloud. The form is the
 * same either way.
 */

/** "Connect Gmail instead": the way to that provider's own sign-in here, or null when the catalog has none. */
export type ConnectInstead = (provider: string) => (() => void) | null;

export function ImapDialog({
  open,
  onClose,
  onConnected,
  connectInstead,
  owner,
  only,
}: {
  open: boolean;
  onClose: () => void;
  onConnected?: (accountId: string) => void;
  connectInstead?: ConnectInstead;
  /** Whose it is, picked ahead. */
  owner?: OwnerChoice;
  /** The only choice offered: "me" for a teamspace's each-person plugin. */
  only?: OwnerChoice;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open ? <ImapContent onClose={onClose} onConnected={onConnected} connectInstead={connectInstead} owner={only ?? owner} only={only} /> : null}
    </Dialog>
  );
}

type Lookup = { state: "idle" } | { state: "looking"; domain: string } | { state: "done"; lookup: MailLookup } | { state: "failed"; message: string };

function ImapContent({
  onClose,
  onConnected,
  connectInstead,
  owner,
  only,
}: {
  onClose: () => void;
  onConnected?: (accountId: string) => void;
  connectInstead?: ConnectInstead;
  owner?: OwnerChoice;
  only?: OwnerChoice;
}) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const admin = workspace.role !== "member";
  const [draft, setDraft] = useState<ImapDraft>(() => emptyImapDraft(owner ?? (admin ? "workspace" : "me")));
  const [shown, setShown] = useState<Partial<Record<string, string>>>({});
  const [revealed, setRevealed] = useState(false);
  const [editingSmtp, setEditingSmtp] = useState(false);
  const [tested, setTested] = useState<{ result: MailCheckResult; at: string; of: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  // The mailbox's name here: null keeps the default ("Acme Email"); the API's words about it.
  const [name, setName] = useState<string | null>(null);
  const [nameProblem, setNameProblem] = useState<string | null>(null);
  const suggested = useQuery(defaultNameQuery(workspace.id, "imap", draft.owner));
  const refresh = useRefreshAfterConnect(workspace.id);
  const ids = { host: useId(), port: useId(), username: useId(), password: useId(), smtpHost: useId(), smtpPort: useId() };
  const [lookup, setLookup] = useState<Lookup>({ state: "idle" });
  // The address looked up last, and the incoming server the lookup filled in: one the person typed stays.
  const lookedUp = useRef<string | null>(null);
  const filledHost = useRef<string | null>(null);
  const fingerprint = JSON.stringify(imapBody(draft, true));
  const stale = tested !== null && tested.of !== fingerprint;

  const change = (next: Partial<ImapDraft>) => {
    setDraft((previous) => ({ ...previous, ...next }));
    setShown({});
    setProblem(null);
  };

  const check = (): boolean => {
    const problems = imapProblems(draft);
    setShown(problems);
    return Object.keys(problems).length === 0;
  };

  /** Looks the address's settings up when it's whole, unless the person typed their own server. */
  async function lookUp() {
    const email = draft.username.trim();
    const domain = lookupDomain(email);
    if (!domain || email === lookedUp.current) return;
    if (draft.host.trim() && draft.host.trim() !== filledHost.current) return;
    lookedUp.current = email;
    setLookup({ state: "looking", domain });
    try {
      const found = await pluginsApi.mailSettings(workspace.id, email);
      if (lookedUp.current !== email) return;
      setLookup({ state: "done", lookup: found });
      if (found.imap) {
        const ours = filledHost.current;
        filledHost.current = found.imap.host;
        // A server the person typed while it looked stays theirs.
        setDraft((previous) => (!previous.host.trim() || previous.host.trim() === ours ? applyLookup(previous, found) : previous));
        setShown({});
      }
    } catch (error) {
      if (lookedUp.current === email) setLookup({ state: "failed", message: error instanceof Error ? error.message : "The lookup didn’t run. Type the settings instead." });
    }
  }

  async function test() {
    if (!check()) return;
    setTesting(true);
    setProblem(null);
    try {
      const result = await pluginsApi.imap<MailCheckResult>(workspace.id, imapBody(draft, true));
      setTested({ result, at: new Date().toISOString(), of: fingerprint });
    } catch (error) {
      const checks = checksFromError(error);
      if (checks) setTested({ result: checks, at: new Date().toISOString(), of: fingerprint });
      else setProblem(error instanceof Error ? error.message : "The test didn't run. Try again.");
    } finally {
      setTesting(false);
    }
  }

  async function connect() {
    if (!check()) return;
    setConnecting(true);
    setProblem(null);
    setNameProblem(null);
    try {
      const given = chosenName(name, suggested.data?.name);
      const saved = await pluginsApi.imap<Account>(workspace.id, { ...imapBody(draft, false), ...(given !== undefined ? { name: given } : {}) });
      refresh(saved.id);
      onConnected?.(saved.id);
      setAccount(saved);
    } catch (error) {
      const checks = checksFromError(error);
      const named = nameError(error);
      if (checks) setTested({ result: checks, at: new Date().toISOString(), of: fingerprint });
      else if (named) setNameProblem(named);
      else setProblem(error instanceof Error ? error.message : "Couldn't connect. Try again.");
    } finally {
      setConnecting(false);
    }
  }

  // Connected: the account with its rules (W121c), as any other connect ends.
  if (account) {
    return (
      <ConnectedView
        account={account}
        workspaceId={workspace.id}
        onClose={onClose}
        onSeeAccount={() => {
          onClose();
          void navigate(at.pluginAccount(account));
        }}
      />
    );
  }

  const busy = testing || connecting;
  const result = tested?.result ?? null;
  return (
    <DialogContent className="gap-0 p-0 sm:max-w-[640px]">
      <div className="flex items-start gap-3 px-5 pt-5 pb-1 pr-12">
        <ProviderTile provider="imap" name="Email (IMAP)" size={32} />
        <div className="flex min-w-0 flex-col gap-1">
          <DialogTitle className="font-sans text-base leading-[22px] tracking-normal">Connect IMAP email</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">For mail servers without a Connect button. Use an app password.</DialogDescription>
        </div>
      </div>
      <form
        id="imap-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void connect();
        }}
        className="flex flex-col"
      >
        <div className="flex flex-wrap items-center gap-3 px-5 pt-4">
          <span className="w-30 shrink-0 text-sm font-medium text-foreground">Whose account</span>
          {only === "me" ? (
            <span className="text-sm text-muted-foreground">Yours: each person here connects their own</span>
          ) : (
            <OwnerSegments
              value={draft.owner}
              admin={admin}
              workspace={workspace}
              onChange={(next) => {
                // A name typed for the other owner's mailbox doesn't carry over.
                if (next !== draft.owner) setName(null);
                change({ owner: next });
              }}
            />
          )}
          <span className="flex-1" />
          {draft.owner === "workspace" ? (
            <UsedByInline draft={draft} workspaceId={workspace.id} invalid={Boolean(shown.usedBy)} onChange={(usedBy) => change({ usedBy })} />
          ) : null}
        </div>
        <AccountNameField
          className="px-5 pt-4"
          workspaceId={workspace.id}
          provider="imap"
          owner={draft.owner}
          value={name}
          error={nameProblem}
          onChange={(next) => {
            setName(next);
            setNameProblem(null);
          }}
        />
        <div className="flex flex-col gap-3.5 px-5 pt-4.5">
          <div className="flex gap-3">
            <Labeled label="Username" htmlFor={ids.username} error={shown.username} className="min-w-0 flex-1 basis-0">
              <Input
                id={ids.username}
                size="lg"
                type="email"
                autoFocus
                autoComplete="off"
                spellCheck={false}
                placeholder="sales@acme.example"
                value={draft.username}
                aria-invalid={shown.username ? true : undefined}
                onChange={(event) => change({ username: event.target.value })}
                onBlur={() => void lookUp()}
              />
            </Labeled>
            <Labeled
              label="App password"
              htmlFor={ids.password}
              error={shown.password}
              hint="Not your sign-in password. Make one in mail settings."
              className="min-w-0 flex-1 basis-0"
            >
              <InputGroup size="lg" className="h-8.5">
                <InputGroupInput
                  id={ids.password}
                  type={revealed ? "text" : "password"}
                  autoComplete="new-password"
                  spellCheck={false}
                  value={draft.password}
                  aria-invalid={shown.password ? true : undefined}
                  onChange={(event) => change({ password: event.target.value })}
                />
                <InputGroupAddon align="end">
                  <button
                    type="button"
                    aria-label={revealed ? "Hide the password" : "Show the password"}
                    aria-pressed={revealed}
                    onClick={() => setRevealed((value) => !value)}
                    className="flex size-5 items-center justify-center rounded-sm outline-none hover:text-foreground focus-visible:text-foreground"
                  >
                    <HugeiconsIcon icon={revealed ? ViewIcon : ViewOffSlashIcon} strokeWidth={1.75} className="size-4" />
                  </button>
                </InputGroupAddon>
              </InputGroup>
            </Labeled>
          </div>
          {lookup.state !== "idle" ? <LookupLine lookup={lookup} connectInstead={connectInstead} onClose={onClose} /> : null}
          <div className="flex gap-3">
            <Labeled label="Incoming server" htmlFor={ids.host} error={shown.host} className="min-w-0 flex-1">
              <Input
                id={ids.host}
                size="lg"
                autoComplete="off"
                spellCheck={false}
                placeholder="imap.acme.example"
                value={draft.host}
                aria-invalid={shown.host ? true : undefined}
                onChange={(event) => change({ host: event.target.value })}
              />
            </Labeled>
            <Labeled label="Port" htmlFor={ids.port} error={shown.port} className="w-22 shrink-0">
              <Input
                id={ids.port}
                size="lg"
                inputMode="numeric"
                value={draft.port}
                aria-invalid={shown.port ? true : undefined}
                onChange={(event) => change({ port: event.target.value.replace(/\D/g, "").slice(0, 5) })}
              />
            </Labeled>
            <Labeled label="Security" className="w-33 shrink-0">
              <SecuritySelect
                label="Security"
                value={draft.security}
                onChange={(security) => change({ security, port: String(DEFAULT_PORTS[security].imap) })}
              />
            </Labeled>
          </div>
          {editingSmtp ? (
            <SmtpFields
              draft={draft}
              ids={ids}
              error={shown.smtp}
              onChange={(smtp) => change({ smtp })}
              onDone={() => setEditingSmtp(false)}
            />
          ) : (
            <div className="flex h-10 shrink-0 items-center gap-2.5 rounded-md border border-dashed border-border-focus px-3">
              <HugeiconsIcon icon={SentIcon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="text-sm font-medium text-foreground">Sending</span>
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{sendingLine(draft)}</span>
              <button
                type="button"
                onClick={() => {
                  setEditingSmtp(true);
                  if (!draft.smtp) change({ smtp: { host: guessSmtpHost(draft.host), port: String(DEFAULT_PORTS.tls.smtp), security: "tls" } });
                }}
                className="text-xs font-medium text-link outline-none hover:underline focus-visible:underline"
              >
                Change
              </button>
            </div>
          )}
        </div>
        <TestPanel result={result} stale={stale} testedAt={tested?.at ?? null} testing={testing} disabled={busy} onTest={() => void test()} />
        <p className="mx-5 mt-2.5 flex items-center gap-2 text-xs text-muted-foreground">
          <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
          If a step fails, it says which one in plain words, like “Wrong password” or “Port 993 is closed”.
        </p>
        {problem ? <p className="px-5 pt-3 text-xs text-destructive">{problem}</p> : null}
      </form>
      <div className="mt-4.5 flex items-center gap-2 rounded-b-xl border-t border-border bg-sidebar px-5 py-3">
        <HugeiconsIcon icon={ViewOffSlashIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">After saving, the password is hidden for good.</span>
        <DialogClose render={<Button variant="outline" disabled={connecting} />}>Cancel</DialogClose>
        <Button type="submit" form="imap-form" shortcut="mod+enter" loading={connecting} disabled={testing}>
          Connect
        </Button>
      </div>
    </DialogContent>
  );
}

/** Under the address: the lookup at work, what it filled in and from where, or what to do instead. */
function LookupLine({ lookup, connectInstead, onClose }: { lookup: Exclude<Lookup, { state: "idle" }>; connectInstead?: ConnectInstead; onClose: () => void }) {
  if (lookup.state === "looking") {
    return (
      <p className="-mt-1 flex h-5 items-center gap-2 text-xs text-muted-foreground" role="status">
        <HugeiconsIcon icon={Loading03Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 animate-spin" />
        Looking up {lookup.domain}’s mail settings
      </p>
    );
  }
  if (lookup.state === "failed") {
    return (
      <p className="-mt-1 flex min-h-5 items-center gap-2 text-xs text-muted-foreground" role="status">
        <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
        {lookup.message}
      </p>
    );
  }
  const line = lookupLine(lookup.lookup);
  const instead = lookup.lookup.useProvider ? (connectInstead?.(lookup.lookup.useProvider) ?? null) : null;
  return (
    <div
      role="status"
      className={cn(
        "-mt-1 flex min-h-8 items-center gap-2 rounded-md px-2.5 py-1.5 text-xs",
        line.tone === "found" ? "bg-success/6 text-foreground" : line.tone === "instead" ? "bg-tint text-tint-foreground" : "bg-muted text-muted-foreground",
      )}
    >
      <HugeiconsIcon
        icon={line.tone === "found" ? MagicWand01Icon : InformationCircleIcon}
        strokeWidth={1.75}
        aria-hidden
        className={cn("size-3.5 shrink-0", line.tone === "found" && "text-success")}
      />
      <span className="min-w-0 flex-1">
        {line.text}
        {line.appPassword ? <span className="text-muted-foreground"> · Needs an app password</span> : null}
      </span>
      {line.help ? (
        <a href={line.help} target="_blank" rel="noreferrer" className="shrink-0 font-medium text-link outline-none hover:underline focus-visible:underline">
          How to make one
        </a>
      ) : null}
      {instead && lookup.lookup.useProvider ? (
        <Button
          variant="outline"
          size="sm"
          className="h-6.5 shrink-0 bg-background px-2"
          onClick={() => {
            onClose();
            instead();
          }}
        >
          Connect {insteadName(lookup.lookup.useProvider)}
        </Button>
      ) : null}
    </div>
  );
}

function Labeled({
  label,
  htmlFor,
  error,
  hint,
  className,
  children,
}: {
  label: string;
  htmlFor?: string;
  error?: string;
  hint?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={htmlFor} className="text-sm font-medium text-foreground">
        {label}
      </label>
      {children}
      {error ? <FieldError>{error}</FieldError> : hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
    </div>
  );
}

/** Yours or the workspace's: two segments on a gray track. Members add their own only. */
function OwnerSegments({
  value,
  admin,
  workspace,
  onChange,
}: {
  value: OwnerChoice;
  admin: boolean;
  workspace: { name: string; logo?: string | null; color?: string | null };
  onChange: (owner: OwnerChoice) => void;
}) {
  const name = useId();
  const options: Array<{ value: OwnerChoice; label: string; disabled: boolean }> = [
    { value: "me", label: "Yours", disabled: false },
    { value: "workspace", label: `${workspace.name}’s`, disabled: !admin },
  ];
  return (
    <div role="radiogroup" aria-label="Whose account" className="flex gap-0.5 rounded-md bg-muted p-0.5">
      {options.map((option) => {
        const checked = value === option.value;
        return (
          <label
            key={option.value}
            title={option.disabled ? "Owners and admins add the workspace’s" : undefined}
            className={cn(
              "flex h-7 cursor-default items-center gap-1.5 rounded-sm border border-transparent px-2.5 text-sm whitespace-nowrap text-muted-foreground transition-colors select-none has-[:focus-visible]:border-border-focus",
              !option.disabled && "hover:text-foreground",
              option.disabled && "opacity-50",
              checked && "bg-background font-medium text-foreground shadow-xs dark:bg-accent",
            )}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={checked}
              disabled={option.disabled}
              onChange={() => onChange(option.value)}
              className="sr-only"
            />
            {option.value === "me" ? (
              <HugeiconsIcon icon={UserIcon} strokeWidth={2} aria-hidden className="size-3.5" />
            ) : (
              <WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={16} className="size-3.5 rounded-[4px] text-[8px]" />
            )}
            {option.label}
          </label>
        );
      })}
    </div>
  );
}

/** "Used by [Sales]": the chips, each opening the picker. */
function UsedByInline({ draft, workspaceId, invalid, onChange }: { draft: ImapDraft; workspaceId: string; invalid: boolean; onChange: (usedBy: ImapDraft["usedBy"]) => void }) {
  const { choices, teamOf } = useUsedByChoices(workspaceId);
  return (
    <span className="flex items-center gap-1.5">
      <span className={cn("text-xs", invalid ? "text-destructive" : "text-muted-foreground")}>Used by</span>
      <UsedByMenu
        value={draft.usedBy}
        choices={choices}
        align="end"
        onToggle={(entry) => onChange(toggleEntry(draft.usedBy, entry))}
        trigger={
          <button
            type="button"
            aria-invalid={invalid || undefined}
            className="flex min-h-6 items-center gap-1 rounded-[5px] border border-border outline-none hover:bg-accent focus-visible:border-border-focus aria-invalid:border-destructive"
          >
            {draft.usedBy.length ? (
              draft.usedBy.map((entry) => <TeamChip key={`${entry.teamId}:${entry.folder ?? ""}`} entry={entry} team={teamOf(entry.teamId)} className="pr-2" />)
            ) : (
              <span className="px-2 text-xs text-muted-foreground">Pick a team folder</span>
            )}
          </button>
        }
      />
    </span>
  );
}

function SecuritySelect({ label, value, onChange }: { label: string; value: MailSecurity; onChange: (security: MailSecurity) => void }) {
  return (
    <Select value={value} onValueChange={(next) => next && onChange(next as MailSecurity)} items={SECURITY_LABELS}>
      <SelectTrigger aria-label={label} size="lg" className="h-8.5 w-full">
        <SelectValue>
          {(key: string | null) => (
            <span className="flex items-center gap-1.5">
              <HugeiconsIcon icon={LockIcon} strokeWidth={2.2} aria-hidden className="size-3 text-success" />
              {SECURITY_LABELS[(key as MailSecurity) ?? "tls"]}
            </span>
          )}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="tls">SSL/TLS</SelectItem>
        <SelectItem value="starttls">STARTTLS</SelectItem>
      </SelectContent>
    </Select>
  );
}

/** "Sending · Change": the outgoing server, its port and security; same username and password. */
function SmtpFields({
  draft,
  ids,
  error,
  onChange,
  onDone,
}: {
  draft: ImapDraft;
  ids: { smtpHost: string; smtpPort: string };
  error?: string;
  onChange: (smtp: ImapDraft["smtp"]) => void;
  onDone: () => void;
}) {
  const smtp = draft.smtp ?? { host: guessSmtpHost(draft.host), port: String(DEFAULT_PORTS.tls.smtp), security: "tls" as MailSecurity };
  return (
    <div className="flex flex-col gap-2 rounded-md border border-dashed border-border-focus p-3">
      <div className="flex items-center gap-2.5">
        <HugeiconsIcon icon={SentIcon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="text-sm font-medium text-foreground">Sending</span>
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">Same username and password</span>
        <button type="button" onClick={onDone} className="text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
          Done
        </button>
      </div>
      <div className="flex gap-3">
        <Labeled label="Outgoing server" htmlFor={ids.smtpHost} error={error} className="min-w-0 flex-1">
          <Input
            id={ids.smtpHost}
            size="lg"
            autoComplete="off"
            spellCheck={false}
            value={smtp.host}
            aria-invalid={error ? true : undefined}
            onChange={(event) => onChange({ ...smtp, host: event.target.value })}
          />
        </Labeled>
        <Labeled label="Port" htmlFor={ids.smtpPort} className="w-22 shrink-0">
          <Input
            id={ids.smtpPort}
            size="lg"
            inputMode="numeric"
            value={smtp.port}
            onChange={(event) => onChange({ ...smtp, port: event.target.value.replace(/\D/g, "").slice(0, 5) })}
          />
        </Labeled>
        <Labeled label="Security" className="w-33 shrink-0">
          <SecuritySelect
            label="Sending security"
            value={smtp.security}
            onChange={(security) => onChange({ ...smtp, security, port: String(DEFAULT_PORTS[security].smtp) })}
          />
        </Labeled>
      </div>
    </div>
  );
}

/** The three checks: Test (again), the verdict, when it ran, then one card per check. */
export function TestPanel({
  result,
  stale,
  testedAt,
  testing,
  disabled,
  onTest,
}: {
  result: MailCheckResult | null;
  stale: boolean;
  testedAt: string | null;
  testing: boolean;
  disabled: boolean;
  onTest: () => void;
}) {
  const said = stale ? { tone: "muted" as const, text: "Changed since the test" } : verdict(result);
  const tone = stale ? "muted" : said.tone;
  return (
    <div
      className={cn(
        "mx-5 mt-4.5 flex flex-col gap-2.5 rounded-lg border p-3.5",
        tone === "success" ? "border-success/20 bg-success/4" : tone === "destructive" ? "border-destructive/20 bg-destructive/4" : "border-border bg-sidebar",
      )}
    >
      <div className="flex items-center gap-2.5">
        <Button variant="outline" className="h-7.5 bg-background" loading={testing} disabled={disabled && !testing} onClick={onTest}>
          <HugeiconsIcon icon={PlayIcon} strokeWidth={2} data-icon="inline-start" className="size-3.5" />
          {result ? "Test again" : "Test"}
        </Button>
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-sm font-semibold",
            tone === "success" ? "text-success" : tone === "destructive" ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {said.text}
        </span>
        {testedAt && !stale ? <span className="shrink-0 text-xs text-muted-foreground">Tested {testedAgo(testedAt)}</span> : null}
      </div>
      <ul aria-label="Checks" className="flex gap-2">
        {(result?.checks ?? UNTESTED).map((check) => (
          <CheckCard key={check.id} check={stale ? { ...check, ok: null } : check} />
        ))}
      </ul>
    </div>
  );
}

function testedAgo(iso: string): string {
  const said = timeAgo(iso);
  return said === "Now" ? "just now" : said.charAt(0).toLowerCase() + said.slice(1);
}

function CheckCard({ check }: { check: MailCheck }) {
  return (
    <li className="flex min-w-0 flex-1 basis-0 items-center gap-2 rounded-md border border-border bg-background p-2.5">
      {check.ok === true ? (
        <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.2} aria-label="Passed" className="size-4 shrink-0 text-success" />
      ) : check.ok === false ? (
        <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2.2} aria-label="Failed" className="size-4 shrink-0 text-destructive" />
      ) : (
        <span aria-label="Not run" className="size-4 shrink-0 rounded-full border-[1.5px] border-border-focus" />
      )}
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-xs font-medium text-foreground">{checkTitle(check)}</span>
        {check.detail || check.problem ? (
          <span className={cn("truncate text-[11px] leading-3.5", check.ok === false ? "text-destructive" : "text-muted-foreground")}>{check.ok === false ? (check.problem ?? check.detail) : check.detail}</span>
        ) : null}
      </span>
    </li>
  );
}
