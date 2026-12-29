import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@otterflo/ui/components/dialog";
import { RadioGroup } from "@otterflo/ui/components/radio-group";
import { toast } from "@otterflo/ui/components/sonner";
import { ArrowUpRight01Icon, HugeiconsIcon, Link01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { at } from "@/lib/links";
import { accountPatch, kindsOf } from "./abilities";
import { AccountNameField, chosenName, nameError } from "./account-name";
import { accountQuery, defaultNameQuery, pluginsApi, useRefreshAfterConnect, useSaveAccount } from "./api";
import { isKeyProvider, keyCopy, keyError, keyProblem } from "./api-key";
import { type ConnectRequest, WhoSignsIn, type WhoSignsInChoice } from "./discover/connect-dialog";
import { adminLinkLabel, connectEnding, type EndingBadge } from "./endings";
import { providerLine } from "./format";
import { onReturn, openBlankTab, sendTabTo, STALE_AFTER_MS } from "./hand-off";
import { ProviderTile } from "./provider-tile";
import { RuleRows } from "./rules-card";
import { UsedByPicker } from "./sharing-picker";
import type { Account, CatalogEntry, ConnectFlow, OwnerChoice, UsedByEntry } from "./types";
import { UsedByField } from "./used-by";
import { AppWindowHead, Labeled, SecretInput, WayCard } from "./window-parts";

/*
 * Connecting an account: whose it is and who can use it, the sign-in on the app's own page in a new tab and the
 * wait for it, then the account with its rules. Signing in again starts at the wait. An app that connects with a
 * key takes the pasted key instead, and connects at once.
 */

/** Signing in again brings the tab its click opened (`openBlankTab`): one opened later would be blocked. */
export type ConnectStart =
  | {
      kind: "connect";
      entry: CatalogEntry;
      /** Whose it is, picked ahead: "me" from a team's each-person nudge (contracts/plugins.md, "Teamspace plugins"). */
      owner?: OwnerChoice;
      /** Who can use a workspace account, picked ahead: a team's Plugins. */
      usedBy?: UsedByEntry[];
      /** The only choice there is: "me" for a teamspace's each-person plugin, where nobody connects one for the team. */
      only?: OwnerChoice;
      /** The request it answers: its folder starts on. */
      request?: ConnectRequest;
    }
  | { kind: "reconnect"; account: Account; tab: Window | null };

export function ConnectDialog({
  start,
  onClose,
  onConnected,
}: {
  start: ConnectStart | null;
  onClose: () => void;
  /** A new account (not a refreshed one) is marked "New" in the list. */
  onConnected?: (accountId: string, refreshed: boolean) => void;
}) {
  const shown = useRef<ConnectStart | null>(null);
  if (start) shown.current = start;
  const current = start ?? shown.current;
  return (
    <Dialog open={start !== null} onOpenChange={(open) => !open && onClose()}>
      {current ? (
        <ConnectContent
          key={current.kind === "connect" ? `connect:${current.entry.provider}` : `reconnect:${current.account.id}`}
          start={current}
          onClose={onClose}
          onConnected={onConnected}
        />
      ) : null}
    </Dialog>
  );
}

/** What an app's accounts are called. */
function ownerCopy(entry: Pick<CatalogEntry, "group" | "provider">) {
  if (entry.group === "social") return { yours: "profile", shared: "A page the team shares, like the company page" };
  if (entry.group === "email") return { yours: "mailbox", shared: "A mailbox the team shares, like the support inbox" };
  return { yours: "account", shared: "An account the team shares" };
}

type Phase =
  | { step: "choose" }
  | { step: "waiting"; flow: ConnectFlow; startedAt: number }
  | { step: "ended"; flow: ConnectFlow }
  | { step: "connected"; accountId: string; refreshed: boolean };

function ConnectContent({ start, onClose, onConnected }: { start: ConnectStart; onClose: () => void; onConnected?: (accountId: string, refreshed: boolean) => void }) {
  const { workspace, me } = useActiveWorkspace();
  const navigate = useNavigate();
  const provider = start.kind === "connect" ? { provider: start.entry.provider, name: start.entry.name, group: start.entry.group } : { provider: start.account.provider, name: start.account.providerName, group: start.account.group };
  const [phase, setPhase] = useState<Phase>({ step: "choose" });
  const refresh = useRefreshAfterConnect(workspace.id);
  const queryClient = useQueryClient();
  const teams = useQuery(teamsQuery(workspace.id));
  const tab = useRef<Window | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // The API's words about the new account's name, under the Name field.
  const [nameProblem, setNameProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Open the account's rules once it connects.
  const rulesNext = useRef(false);

  // Signing in again goes straight to the provider, in the tab its click opened.
  const reconnecting = useRef(false);
  useEffect(() => {
    if (start.kind !== "reconnect" || reconnecting.current) return;
    reconnecting.current = true;
    tab.current = start.tab;
    void begin(() => pluginsApi.reconnect(start.account.id));
  }, []);

  async function begin(create: () => Promise<ConnectFlow>) {
    setBusy(true);
    setProblem(null);
    setNameProblem(null);
    try {
      const flow = await create();
      if (flow.url) sendTabTo(tab.current, flow.url);
      setPhase({ step: "waiting", flow, startedAt: Date.now() });
    } catch (error) {
      tab.current?.close();
      tab.current = null;
      const named = nameError(error);
      if (named) setNameProblem(named);
      else setProblem(error instanceof Error ? error.message : "Couldn't start. Try again.");
      if (start.kind === "reconnect") setPhase({ step: "ended", flow: endedFlow(provider.provider, error) });
    } finally {
      setBusy(false);
    }
  }

  function finished(flow: ConnectFlow) {
    if (flow.status === "connected" && flow.account && rulesNext.current) {
      refresh(flow.account.id);
      onConnected?.(flow.account.id, flow.refreshed);
      onClose();
      void navigate(at.pluginAccount({ id: flow.account.id }));
      return;
    }
    if (flow.status === "connected" && flow.account) {
      refresh(flow.account.id);
      onConnected?.(flow.account.id, flow.refreshed);
      if (flow.refreshed) toast.success(`${provider.name} is connected again`, { description: "Same account, refreshed." });
      setPhase({ step: "connected", accountId: flow.account.id, refreshed: flow.refreshed });
    } else {
      setPhase({ step: "ended", flow });
    }
  }

  if (phase.step === "waiting") {
    return (
      <Waiting
        provider={provider}
        flow={phase.flow}
        startedAt={phase.startedAt}
        onOpenAgain={() => phase.flow.url && sendTabTo(null, phase.flow.url)}
        onCancel={() => {
          void pluginsApi.cancelFlow(phase.flow.id).catch(() => undefined);
          onClose();
        }}
        onFinished={finished}
      />
    );
  }
  if (phase.step === "ended") {
    return (
      <Ended
        provider={provider}
        flow={phase.flow}
        viewerId={me.user.id}
        workspaceName={workspace.name}
        onTryAgain={
          start.kind === "connect"
            ? () => setPhase({ step: "choose" })
            : () => {
                // Signing in again starts over at the provider, in a tab opened on this click.
                tab.current = openBlankTab();
                setPhase({ step: "choose" });
                void begin(() => pluginsApi.reconnect(start.account.id));
              }
        }
        onSeeAccount={(account) => {
          onClose();
          void navigate(at.pluginAccount(account));
        }}
        onClose={onClose}
      />
    );
  }
  if (phase.step === "connected") return <Connected accountId={phase.accountId} onClose={onClose} />;
  if (start.kind === "reconnect") {
    // Waiting for the API to answer the reconnect.
    return (
      <WaitingWindow provider={provider} title={`Opening ${provider.name}`} line={problem ?? "One moment"} spinning />
    );
  }
  /** A pasted key: connects at once, or says what's wrong with the key. */
  async function connectKey(entry: CatalogEntry, owner: OwnerChoice, usedBy: UsedByEntry[], apiKey: string, name?: string): Promise<{ field: "apiKey" | null; message: string } | null> {
    setBusy(true);
    setProblem(null);
    setNameProblem(null);
    try {
      const account = await pluginsApi.apiKey(workspace.id, {
        provider: entry.provider,
        owner,
        ...(owner === "workspace" ? { usedBy: usedBy.map(({ teamId, folder }) => ({ teamId, folder })) } : {}),
        apiKey: apiKey.trim(),
        ...(name !== undefined ? { name } : {}),
      });
      refresh(account.id);
      onConnected?.(account.id, false);
      setPhase({ step: "connected", accountId: account.id, refreshed: false });
      return null;
    } catch (error) {
      const named = nameError(error);
      if (named) {
        setNameProblem(named);
        return { field: null, message: named };
      }
      const refused = keyError(error);
      if (!refused.field) setProblem(refused.message);
      return refused;
    } finally {
      setBusy(false);
    }
  }

  /**
   * An owner's or admin's choice: one shared account for the folders switched on, or each person's own, set on each
   * folder, then the caller's own when they are in one of them.
   */
  async function continueWith(entry: CatalogEntry, choice: WhoSignsInChoice) {
    rulesNext.current = choice.rulesNext;
    const nameOf = (teamId: string) => teams.data?.find((team) => team.id === teamId)?.name ?? "";
    const usedBy: UsedByEntry[] = choice.teamIds.map((teamId) => ({ teamId, name: nameOf(teamId), folder: null }));
    if (choice.mode === "shared") {
      if (choice.apiKey !== null) {
        await connectKey(entry, "workspace", usedBy, choice.apiKey, choice.name);
        return;
      }
      tab.current = openBlankTab();
      void begin(() =>
        pluginsApi.connect(workspace.id, {
          provider: entry.provider,
          owner: "workspace",
          usedBy: usedBy.map(({ teamId, folder }) => ({ teamId, folder })),
          ...(choice.name !== undefined ? { name: choice.name } : {}),
        }),
      );
      return;
    }
    const ownNext = choice.teamIds.some((teamId) => {
      const team = teams.data?.find((candidate) => candidate.id === teamId);
      return !!team && (team.isMember || team.isGeneral);
    });
    // Open the tab on the click: browsers block one opened after the requests return.
    if (ownNext && choice.apiKey === null) tab.current = openBlankTab();
    setBusy(true);
    setProblem(null);
    try {
      for (const teamId of choice.teamIds) await pluginsApi.setTeamPlugin(workspace.id, teamId, entry.provider, "each_person");
    } catch (error) {
      tab.current?.close();
      tab.current = null;
      setProblem(error instanceof Error ? error.message : "Couldn't turn it on. Try again.");
      setBusy(false);
      return;
    } finally {
      void queryClient.invalidateQueries({ queryKey: ["workspaces", workspace.id, "plugins"] });
    }
    setBusy(false);
    if (!ownNext) {
      toast.success(`${entry.name} is on for ${usedBy.map((entry) => entry.name).filter(Boolean).join(", ") || "those folders"}`, { description: "Each person signs in from Plugins." });
      onClose();
      return;
    }
    if (choice.apiKey !== null) {
      await connectKey(entry, "me", [], choice.apiKey, choice.name);
      return;
    }
    void begin(() => pluginsApi.connect(workspace.id, { provider: entry.provider, owner: "me", ...(choice.name !== undefined ? { name: choice.name } : {}) }));
  }

  const wholeFolders = (start.usedBy ?? []).every((entry) => !entry.folder);
  if (workspace.role !== "member" && !start.only && start.owner !== "me" && start.entry.kind === "account" && wholeFolders) {
    return (
      <WhoSignsIn
        entry={start.entry}
        request={start.request ?? null}
        presetTeams={(start.usedBy ?? []).map((entry) => entry.teamId)}
        keyed={isKeyProvider(start.entry)}
        busy={busy}
        problem={problem}
        nameProblem={nameProblem}
        onNameChange={() => setNameProblem(null)}
        onContinue={(choice) => void continueWith(start.entry, choice)}
      />
    );
  }

  return (
    <Choose
      entry={start.entry}
      preset={{ owner: start.owner, usedBy: start.usedBy, only: start.only }}
      workspace={workspace}
      busy={busy}
      problem={problem}
      nameProblem={nameProblem}
      onNameChange={() => setNameProblem(null)}
      onConnectKey={(owner, usedBy, apiKey, name) => connectKey(start.entry, owner, usedBy, apiKey, name)}
      onContinue={(owner, usedBy, name) => {
        // Open the tab on the click: browsers block one opened after the request returns.
        tab.current = openBlankTab();
        void begin(() =>
          pluginsApi.connect(workspace.id, {
            provider: start.entry.provider,
            owner,
            ...(owner === "workspace" ? { usedBy: usedBy.map(({ teamId, folder }) => ({ teamId, folder })) } : {}),
            ...(name !== undefined ? { name } : {}),
          }),
        );
      }}
    />
  );
}

function endedFlow(provider: string, error: unknown): ConnectFlow {
  return {
    id: "",
    provider,
    owner: "me",
    status: "failed",
    url: null,
    expiresAt: new Date().toISOString(),
    account: null,
    refreshed: false,
    error: { code: "internal_error", message: error instanceof Error ? error.message : "Couldn't start. Try again." },
  };
}

// Whose account it is ------------------------------------------------------------------------------

function Choose({
  entry,
  preset,
  workspace,
  busy,
  problem,
  nameProblem,
  onNameChange,
  onContinue,
  onConnectKey,
}: {
  entry: CatalogEntry;
  preset?: { owner?: OwnerChoice; usedBy?: UsedByEntry[]; only?: OwnerChoice };
  workspace: ReturnType<typeof useActiveWorkspace>["workspace"];
  busy: boolean;
  problem: string | null;
  /** The API's words about the name, under its field. */
  nameProblem: string | null;
  onNameChange: () => void;
  /** `name`: the one the person gave it; undefined for the default. */
  onContinue: (owner: OwnerChoice, usedBy: UsedByEntry[], name: string | undefined) => void;
  /** A pasted key: the refusal's words (under the key when it's about the key), or null once connected. */
  onConnectKey: (owner: OwnerChoice, usedBy: UsedByEntry[], apiKey: string, name: string | undefined) => Promise<{ field: "apiKey" | null; message: string } | null>;
}) {
  const admin = workspace.role !== "member";
  // Nobody but owners and admins connects one for the team, so nobody else has anything to pick.
  const picks = admin && !preset?.only;
  const [owner, setOwner] = useState<OwnerChoice>(preset?.only ?? (admin ? (preset?.owner ?? "workspace") : "me"));
  const [usedBy, setUsedBy] = useState<UsedByEntry[]>(preset?.usedBy ?? []);
  const [missing, setMissing] = useState(false);
  const keyed = isKeyProvider(entry);
  const [apiKey, setApiKey] = useState("");
  const [keyMessage, setKeyMessage] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const suggested = useQuery(defaultNameQuery(workspace.id, entry.provider, owner));
  const copy = ownerCopy(entry);
  const usedById = useId();
  const submit = () => {
    if (owner === "workspace" && usedBy.length === 0) {
      setMissing(true);
      return;
    }
    if (keyed) {
      const wrong = keyProblem(apiKey);
      setKeyMessage(wrong);
      if (wrong) return;
      void onConnectKey(owner, usedBy, apiKey, chosenName(name, suggested.data?.name)).then((refused) => refused?.field && setKeyMessage(refused.message));
      return;
    }
    onContinue(owner, usedBy, chosenName(name, suggested.data?.name));
  };
  let whose = "Yours alone: only agents working for you use it.";
  if (picks) whose = "Whose account is it? You can change who may use it later.";
  else if (!admin && !preset?.only) whose += " An owner or admin connects one for the team.";
  return (
    <DialogContent className="sm:max-w-[480px]">
      <AppWindowHead app={entry} title={picks ? `Connect ${entry.name}` : `Connect your ${entry.name}`}>
        {whose}
      </AppWindowHead>
      {picks ? (
        <RadioGroup
          aria-label="Whose account"
          value={owner}
          onValueChange={(next: OwnerChoice) => {
            // A name typed for the other owner's account doesn't carry over.
            setName(null);
            setOwner(next);
          }}
          className="grid gap-2 sm:grid-cols-2"
        >
          <WayCard value="me" title="Yours" line={`Your own ${copy.yours}. Only agents working for you use it.`} />
          <WayCard value="workspace" title={`${workspace.name}’s`} line={`${copy.shared}.`} />
        </RadioGroup>
      ) : null}
      {owner === "workspace" ? (
        <Labeled label="Who can use it" htmlFor={usedById} error={missing && usedBy.length === 0 ? "Pick at least one team folder or subfolder." : null}>
          <UsedByField
            id={usedById}
            value={usedBy}
            workspaceId={workspace.id}
            onChange={(next) => {
              setUsedBy(next);
              setMissing(false);
            }}
          />
        </Labeled>
      ) : null}
      <AccountNameField
        workspaceId={workspace.id}
        provider={entry.provider}
        owner={owner}
        value={name}
        error={nameProblem}
        onChange={(next) => {
          setName(next);
          onNameChange();
        }}
      />
      {keyed ? (
        <KeyFields
          entry={entry}
          value={apiKey}
          error={keyMessage}
          onChange={(next) => {
            setApiKey(next);
            setKeyMessage(null);
          }}
          onSubmit={submit}
        />
      ) : null}
      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
      <DialogFooter>
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">
          {keyed ? "The key goes to Otterflo Cloud only, never kept here." : `You sign in on ${entry.name}’s own page. Otterflo never sees the password.`}
        </span>
        <DialogClose render={<Button variant="outline" disabled={busy} />}>Cancel</DialogClose>
        <Button loading={busy} shortcut="mod+enter" onClick={submit}>
          {keyed ? "Connect" : `Continue to ${entry.name}`}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

/** A pasted key: how to make one, then its field, hidden with Show. Enter connects; a refusal about the key shows under it. */
function KeyFields({ entry, value, error, onChange, onSubmit }: { entry: CatalogEntry; value: string; error: string | null; onChange: (next: string) => void; onSubmit: () => void }) {
  const id = useId();
  const copy = keyCopy(entry.name);
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
      className="flex min-w-0 flex-col gap-3"
    >
      <ol className="flex flex-col gap-1 text-sm text-muted-foreground">
        {copy.steps.map((step, index) => (
          <li key={step} className="flex gap-2">
            <span className="w-3 shrink-0 tabular-nums">{index + 1}</span>
            {index === 0 ? `${step} in ${entry.name}` : step}
          </li>
        ))}
      </ol>
      <Labeled label={copy.label} htmlFor={id} error={error} hint={copy.hint}>
        <SecretInput id={id} what="the key" autoFocus placeholder={copy.placeholder} value={value} aria-invalid={error ? true : undefined} onChange={(event) => onChange(event.target.value)} />
      </Labeled>
      {/* Enter connects. */}
      <button type="submit" hidden aria-hidden tabIndex={-1} />
    </form>
  );
}

// The wait, and its endings ----------------------------------------------------------------------------

/** The small window: the app in a ring, a title and a line, then its buttons. */
function WaitingWindow({
  provider,
  title,
  line,
  spinning = false,
  badge,
  below,
  children,
}: {
  provider: Pick<CatalogEntry, "provider" | "name" | "group">;
  title: string;
  line: string;
  spinning?: boolean;
  /** How it ended, marked on the stopped ring. */
  badge?: EndingBadge;
  /** Shown between the line and the buttons (the admin's link). */
  below?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <DialogContent className="grid-cols-[minmax(0,1fr)] justify-items-center gap-4 pt-7 text-center sm:max-w-[360px]" showCloseButton={false}>
      <span className="relative flex size-14 items-center justify-center">
        <ProviderTile provider={provider.provider} name={provider.name} group={provider.group} size={34} />
        <svg aria-hidden width="56" height="56" viewBox="0 0 56 56" className="absolute inset-0" fill="none" strokeWidth="2.5">
          <circle cx="28" cy="28" r="26" stroke="var(--border)" />
          {spinning ? <path d="M28 2A26 26 0 0 1 54 28" stroke="var(--primary)" strokeLinecap="round" className="origin-center animate-spin [animation-duration:1.4s]" /> : null}
        </svg>
        {badge ? <RingBadge badge={badge} /> : null}
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="text-balance wrap-anywhere">{line}</DialogDescription>
      </div>
      {below}
      {children ? <div className="flex flex-wrap justify-center gap-2 pt-1">{children}</div> : null}
    </DialogContent>
  );
}

function Waiting({
  provider,
  flow,
  startedAt,
  onOpenAgain,
  onCancel,
  onFinished,
}: {
  provider: Pick<CatalogEntry, "provider" | "name" | "group">;
  flow: ConnectFlow;
  startedAt: number;
  onOpenAgain: () => void;
  onCancel: () => void;
  onFinished: (flow: ConnectFlow) => void;
}) {
  // Every 2 seconds while it waits, and at once when the last tab says it is back.
  const polled = useQuery({
    queryKey: ["plugin-flows", flow.id],
    queryFn: () => pluginsApi.flow(flow.id),
    initialData: flow,
    refetchInterval: (query) => (query.state.data?.status === "pending" ? 2_000 : false),
    refetchIntervalInBackground: true,
  });
  const { refetch } = polled;
  useEffect(() => onReturn((message) => message.flow === flow.id && void refetch()), [flow.id, refetch]);
  const current = polled.data ?? flow;
  const finishedOnce = useRef(false);
  useEffect(() => {
    if (current.status === "pending" || finishedOnce.current) return;
    finishedOnce.current = true;
    onFinished(current);
  }, [current, onFinished]);
  const [stale, setStale] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setStale(true), Math.max(0, startedAt + STALE_AFTER_MS - Date.now()));
    return () => window.clearTimeout(timer);
  }, [startedAt]);
  return (
    <WaitingWindow
      provider={provider}
      title={`Waiting for ${provider.name}`}
      line={stale ? `Taking a while? Open ${provider.name} again to start over.` : `Finish in the ${provider.name} tab.`}
      spinning
    >
      <Button variant="ghost" size="page" onClick={onCancel}>
        Cancel
      </Button>
      <Button variant="outline" size="page" onClick={onOpenAgain} disabled={!flow.url}>
        Open {provider.name} again
        <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} aria-hidden data-icon="inline-end" className="size-3 text-muted-foreground" />
      </Button>
    </WaitingWindow>
  );
}

/**
 * Canceled at the provider, timed out, already connected here, or signed in as somebody else: a title and a badge per ending, and its next step. Nothing was saved.
 */
function Ended({
  provider,
  flow,
  viewerId,
  workspaceName,
  onTryAgain,
  onSeeAccount,
  onClose,
}: {
  provider: Pick<CatalogEntry, "provider" | "name" | "group">;
  flow: ConnectFlow;
  viewerId: string;
  workspaceName: string;
  onTryAgain: () => void;
  onSeeAccount: (account: { id: string; handle: string }) => void;
  onClose: () => void;
}) {
  const ending = connectEnding(flow, provider.name, { viewerId, workspaceName });
  const seeAccount = ending.seeAccount;
  return (
    <WaitingWindow provider={provider} title={ending.title} line={ending.line} badge={ending.badge} below={ending.adminLink ? <AdminLink link={ending.adminLink} /> : null}>
      <Button variant="ghost" size="page" onClick={onClose}>
        Close
      </Button>
      {seeAccount ? (
        <Button size="page" onClick={() => onSeeAccount(seeAccount)}>
          See the account
        </Button>
      ) : ending.tryAgain ? (
        <Button size="page" onClick={onTryAgain}>
          Try again
        </Button>
      ) : null}
    </WaitingWindow>
  );
}

/**
 * The link the organization's admin opens to approve Otterflo: copied to send them, or opened by
 * the person who is the admin.
 */
function AdminLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(link).then(
      () => {
        setCopied(true);
        toast.success("Link copied", { description: "Send it to your organization’s admin." });
      },
      () => toast.error("Couldn't copy the link", { description: "Open it, then copy it from the address bar." }),
    );
  };
  return (
    <div className="flex w-full flex-col items-center gap-2">
      <div className="flex w-full min-w-0 items-center gap-2 rounded-lg bg-muted py-1.5 pr-1.5 pl-3">
        <HugeiconsIcon icon={Link01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-xs text-foreground" title={link}>
          {adminLinkLabel(link)}
        </span>
        <Button variant="outline" size="sm" className="shrink-0" onClick={copy}>
          {copied ? "Copied" : "Copy link"}
        </Button>
      </div>
      <a href={link} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
        You’re the admin? Open it
        <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} aria-hidden data-icon="inline-end" className="size-3 text-link" />
      </a>
    </div>
  );
}

/** The mark at the ring's lower right: red where it went wrong, gray where it only stopped or waits for somebody else. */
function RingBadge({ badge }: { badge: EndingBadge }) {
  const frame = "absolute top-9.5 left-9.5 flex size-5 items-center justify-center rounded-full border-[1.5px]";
  switch (badge) {
    case "already":
      return (
        <span data-badge={badge} className={cn(frame, "border-popover bg-success")}>
          <svg aria-hidden width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--background)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12.5L10 17L19 7" />
          </svg>
        </span>
      );
    case "expired":
      return (
        <span data-badge={badge} className={cn(frame, "border-border-focus bg-popover")}>
          <svg aria-hidden width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--muted-foreground)" strokeWidth="2.5" strokeLinecap="round">
            <circle cx="12" cy="12" r="8" />
            <path d="M12 8V12L14.5 13.5" />
          </svg>
        </span>
      );
    case "admin":
      return (
        <span data-badge={badge} className={cn(frame, "border-border-focus bg-popover")}>
          <svg aria-hidden width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--muted-foreground)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3L19 6V11.5C19 15.6 16 19 12 21C8 19 5 15.6 5 11.5V6L12 3Z" />
            <path d="M9.5 12L11.3 13.8L14.8 10.2" />
          </svg>
        </span>
      );
    case "different":
      return (
        <span data-badge={badge} className={cn(frame, "border-destructive bg-popover")}>
          <svg aria-hidden width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--destructive)" strokeWidth="2.5" strokeLinecap="round">
            <circle cx="12" cy="8.5" r="3.5" />
            <path d="M5.5 19.5C6.3 16.5 8.9 14.8 12 14.8C15.1 14.8 17.7 16.5 18.5 19.5" />
          </svg>
        </span>
      );
    default:
      return (
        <span data-badge={badge} className={cn(frame, badge === "canceled" ? "border-border-focus bg-popover" : "border-destructive bg-popover")}>
          <svg aria-hidden width="10" height="10" viewBox="0 0 24 24" fill="none" stroke={badge === "canceled" ? "var(--muted-foreground)" : "var(--destructive)"} strokeWidth="3" strokeLinecap="round">
            <path d="M18 6L6 18M6 6L18 18" />
          </svg>
        </span>
      );
  }
}

// Connected: what agents may do ---------------------------------------------------------------------

function Connected({ accountId, onClose }: { accountId: string; onClose: () => void }) {
  const navigate = useNavigate();
  const account = useQuery(accountQuery(accountId));
  if (!account.data) {
    return (
      <DialogContent className="justify-items-center text-center sm:max-w-[360px]">
        <DialogTitle>Connected</DialogTitle>
        <DialogDescription>{account.isError ? "Its rules didn’t load. They are on its page." : "Loading its rules"}</DialogDescription>
      </DialogContent>
    );
  }
  const { data } = account;
  return (
    <ConnectedView
      account={data}
      onClose={onClose}
      onSeeAccount={() => {
        onClose();
        void navigate(at.pluginAccount(data));
      }}
    />
  );
}

/** How connecting ends: the account with its rules, which can be changed right here, and who can use it. */
export function ConnectedView({ account: given, onClose, onSeeAccount }: { account: Account; onClose: () => void; onSeeAccount: () => void }) {
  const { workspace } = useActiveWorkspace();
  const account = useQuery({ ...accountQuery(given.id), initialData: given }).data;
  const save = useSaveAccount(workspace.id, account.id);
  const facts = [providerLine(account.providerName, account.accountKind), account.handle].filter((fact) => fact && fact !== account.name);
  return (
    <DialogContent className="sm:max-w-[520px]">
      <AppWindowHead app={{ provider: account.provider, name: account.providerName, group: account.group }} title={`${account.name} is connected`}>
        {facts.join(" · ")}
      </AppWindowHead>
      <div className="flex min-w-0 flex-col gap-1.5">
        <h3 className="text-sm font-medium">What agents can do</h3>
        <RuleRows
          rows={kindsOf(account).map((kind) => ({ id: kind.id, label: kind.label, rule: kind.rule, takes: kind.takes, held: kind.held }))}
          readOnly={!account.canManage}
          onPick={(id, rule) => save.mutate(accountPatch([{ id, rule }], account), { onError: (error) => toast.error("Couldn’t change the rule", { description: failureText(error, "Try again in a moment.") }) })}
        />
        <p className="text-xs text-muted-foreground">The same for every agent and routine. Its page has a rule for each tool.</p>
      </div>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Who can use it</h3>
        <UsedByPicker account={account} />
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onSeeAccount}>
          See the account
        </Button>
        <Button onClick={onClose}>Done</Button>
      </DialogFooter>
    </DialogContent>
  );
}
