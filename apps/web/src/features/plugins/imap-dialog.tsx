import { useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "@otterflo/ui/components/dialog";
import { Input } from "@otterflo/ui/components/input";
import { Segmented } from "@otterflo/ui/components/segmented";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Cancel01Icon, HugeiconsIcon, InformationCircleIcon, MagicWand01Icon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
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
import { UsedByField } from "./used-by";
import { AppWindowHead, Labeled, SecretInput } from "./window-parts";
import type { Account, MailCheck, MailCheckResult, MailLookup, MailSecurity, OwnerChoice } from "./types";

/*
 * Connect a mailbox (IMAP): whose mailbox, its address and app password, its servers (looked up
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
  const ids = { usedBy: useId(), host: useId(), port: useId(), username: useId(), password: useId(), smtpHost: useId(), smtpPort: useId() };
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

  // Connected: the account with its rules, as any other connect ends.
  if (account) {
    return (
      <ConnectedView
        account={account}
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
    <DialogContent className="sm:max-w-[600px]">
      <AppWindowHead app={{ provider: "imap", name: "Email (IMAP)" }} title="Connect a mailbox">
        For mail servers without a Connect button of their own. Use an app password.
      </AppWindowHead>
      <form
        id="imap-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void connect();
        }}
        className="flex min-w-0 flex-col gap-4"
      >
        {admin && only !== "me" ? (
          <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
            <Labeled label="Whose mailbox">
              <Segmented
                label="Whose mailbox"
                value={draft.owner}
                onChange={(next) => {
                  // A name typed for the other owner's mailbox doesn't carry over.
                  if (next !== draft.owner) setName(null);
                  change({ owner: next });
                }}
                items={[
                  { value: "me", label: "Yours" },
                  { value: "workspace", label: `${workspace.name}’s` },
                ]}
              />
            </Labeled>
            {draft.owner === "workspace" ? (
              <Labeled label="Who can use it" htmlFor={ids.usedBy} error={shown.usedBy}>
                <UsedByField id={ids.usedBy} value={draft.usedBy} workspaceId={workspace.id} onChange={(usedBy) => change({ usedBy })} />
              </Labeled>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Yours alone: only agents working for you use it.</p>
        )}
        <AccountNameField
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
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap gap-3">
            <Labeled label="Username" htmlFor={ids.username} error={shown.username} className="flex-[1_1_220px]">
              <Input
                id={ids.username}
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
              className="flex-[1_1_220px]"
            >
              <SecretInput id={ids.password} what="the password" value={draft.password} aria-invalid={shown.password ? true : undefined} onChange={(event) => change({ password: event.target.value })} />
            </Labeled>
          </div>
          {lookup.state !== "idle" ? <LookupLine lookup={lookup} connectInstead={connectInstead} onClose={onClose} /> : null}
          <div className="flex flex-wrap gap-3">
            <Labeled label="Incoming server" htmlFor={ids.host} error={shown.host} className="flex-[1_1_220px]">
              <Input
                id={ids.host}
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
            <div className="flex min-h-8 min-w-0 items-center gap-2.5">
              <span className="text-sm font-medium text-foreground">Sending</span>
              <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{sendingLine(draft)}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label="Change the outgoing server"
                onClick={() => {
                  setEditingSmtp(true);
                  if (!draft.smtp) change({ smtp: { host: guessSmtpHost(draft.host), port: String(DEFAULT_PORTS.tls.smtp), security: "tls" } });
                }}
              >
                Change
              </Button>
            </div>
          )}
        </div>
        <TestPanel result={result} stale={stale} testedAt={tested?.at ?? null} testing={testing} disabled={busy} onTest={() => void test()} />
        {problem ? (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        ) : null}
      </form>
      <DialogFooter>
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">Once it’s saved, nobody can see the password again.</span>
        <DialogClose render={<Button variant="outline" disabled={connecting} />}>Cancel</DialogClose>
        <Button type="submit" form="imap-form" shortcut="mod+enter" loading={connecting} disabled={testing}>
          Connect
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

/** Under the address: the lookup at work, what it filled in and from where, or what to do instead. */
function LookupLine({ lookup, connectInstead, onClose }: { lookup: Exclude<Lookup, { state: "idle" }>; connectInstead?: ConnectInstead; onClose: () => void }) {
  if (lookup.state === "looking") {
    return (
      <p className="flex h-5 items-center gap-2 text-xs text-muted-foreground" role="status">
        <Spinner aria-hidden className="size-3.5" />
        Looking up {lookup.domain}’s mail settings
      </p>
    );
  }
  if (lookup.state === "failed") {
    return (
      <p className="flex min-h-5 items-center gap-2 text-xs text-muted-foreground" role="status">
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
        "flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg px-3 py-1.5 text-xs",
        line.tone === "none" ? "bg-muted text-muted-foreground" : "bg-muted text-foreground",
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
          className="shrink-0"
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

function SecuritySelect({ label, value, onChange }: { label: string; value: MailSecurity; onChange: (security: MailSecurity) => void }) {
  return (
    <Select value={value} onValueChange={(next) => next && onChange(next as MailSecurity)} items={SECURITY_LABELS}>
      <SelectTrigger aria-label={label} className="w-full">
        <SelectValue>
          {(key: string | null) => (
            <>{SECURITY_LABELS[(key as MailSecurity) ?? "tls"]}</>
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
    <div className="flex min-w-0 flex-col gap-3 rounded-lg border border-line-raised p-3.5">
      <div className="flex items-center gap-2.5">
        <span className="text-sm font-medium text-foreground">Sending</span>
        <span className="min-w-0 flex-1 text-sm text-muted-foreground">Same username and password</span>
        <Button type="button" size="sm" variant="outline" onClick={onDone}>
          Done
        </Button>
      </div>
      <div className="flex flex-wrap gap-3">
        <Labeled label="Outgoing server" htmlFor={ids.smtpHost} error={error} className="flex-[1_1_220px]">
          <Input
            id={ids.smtpHost}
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
    <div className="flex min-w-0 flex-col gap-3 rounded-lg bg-muted p-3.5">
      <div className="flex items-center gap-2.5">
        <Button type="button" variant="outline" loading={testing} disabled={disabled && !testing} onClick={onTest}>
          {result ? "Test again" : "Test"}
        </Button>
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-sm font-medium",
            tone === "success" ? "text-success" : tone === "destructive" ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {said.text}
        </span>
        {testedAt && !stale ? <span className="shrink-0 text-xs text-muted-foreground">Tested {testedAgo(testedAt)}</span> : null}
      </div>
      <ul aria-label="Checks" className="grid gap-x-4 gap-y-2 sm:grid-cols-3">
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
    <li className="flex min-w-0 items-start gap-2">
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
          <span className={cn("text-xs wrap-anywhere", check.ok === false ? "text-destructive" : "text-muted-foreground")}>{check.ok === false ? (check.problem ?? check.detail) : check.detail}</span>
        ) : null}
      </span>
    </li>
  );
}
