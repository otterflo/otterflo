import { useEffect, useId, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@otterflo/ui/components/dialog";
import { FieldError } from "@otterflo/ui/components/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { toast } from "@otterflo/ui/components/sonner";
import {
  ArrowTurnBackwardIcon,
  Folder01Icon,
  HugeiconsIcon,
  Key01Icon,
  Link01Icon,
  LockIcon,
  Shield01Icon,
  Tick02Icon,
  UserIcon,
  ViewIcon,
  ViewOffSlashIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace, initials } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { AccountNameField, chosenName, nameError } from "./account-name";
import { accountQuery, defaultNameQuery, pluginsApi, useRefreshAfterConnect, useUpdateAccount } from "./api";
import { isKeyProvider, keyCopy, keyError, keyProblem } from "./api-key";
import { adminLinkLabel, connectEnding, type EndingBadge } from "./endings";
import { providerLine, usedByLine } from "./format";
import { onReturn, openBlankTab, sendTabTo, STALE_AFTER_MS } from "./hand-off";
import { ConnectedTile, OutMark } from "./plugin-bits";
import { ProviderTile } from "./provider-tile";
import { AbilitiesHeading, AbilityRows } from "./rules";
import { TeamChip, toggleEntry, UsedByField, UsedByMenu, useUsedByChoices } from "./used-by";
import type { Account, CatalogEntry, ConnectFlow, OwnerChoice, UsedByEntry } from "./types";
import { type ConnectRequest, WhoSignsIn, type WhoSignsInChoice } from "./discover/connect-dialog";

/*
 * Connecting an account (W121a to W121c): whose account it is and who can use it, the hand-off
 * to the provider in a new tab and the wait for it, then the account connected with its rules.
 * A Reconnect (W122) starts at the wait. A provider that connects with a key takes a pasted key
 * in place of the hand-off, and connects at once.
 */

/** A Reconnect brings the tab its click opened (`openBlankTab`): one opened later would be blocked. */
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
      /** The request it answers (Discover's Approve): its folder starts on (P14). */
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

/** What W121a says for a provider's kind of account. */
function ownerCopy(entry: Pick<CatalogEntry, "group" | "provider">) {
  if (entry.group === "social") return { yours: "Your own profile", yoursKind: "profile", shared: "A shared page, like the company page", sharedKind: "company page", pick: "Pick the page" };
  if (entry.group === "email") return { yours: "Your own mailbox", yoursKind: "mailbox", shared: "A shared mailbox, like the support inbox", sharedKind: "shared mailbox", pick: "Pick the mailbox" };
  return { yours: "Your own account", yoursKind: "account", shared: "An account the team shares", sharedKind: "account", pick: "Pick the account" };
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
  // P14's Change: open the account's rules once it connects.
  const rulesNext = useRef(false);

  // A Reconnect goes straight to the provider, in the tab its click opened.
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
                // A reconnect starts over at the provider (W151), in a tab opened on this click.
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
      <DialogContent className="gap-0 p-0 sm:max-w-[300px]" showCloseButton={false}>
        <DialogTitle className="sr-only">Reconnecting {provider.name}</DialogTitle>
        <WaitingCard provider={provider} title={`Opening ${provider.name}`} line={problem ?? "One moment"} spinning />
      </DialogContent>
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
   * P14's choice: one shared account for the folders switched on, or each person's own, set on each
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
      toast.success(`${entry.name} is on for ${usedBy.map((entry) => entry.name).filter(Boolean).join(", ") || "those folders"}`, { description: "Each person signs in from their Plugins home." });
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
      me={me.user}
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

// W121a: whose account it is ---------------------------------------------------------------------

function Choose({
  entry,
  preset,
  workspace,
  me,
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
  me: { id: string; name: string };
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
  const only = preset?.only;
  const [owner, setOwner] = useState<OwnerChoice>(only ?? preset?.owner ?? (admin ? "workspace" : "me"));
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
  return (
    <DialogContent className="gap-0 p-0 sm:max-w-[600px]">
      <div className="flex items-start gap-3 px-5 pt-5 pb-1 pr-12">
        <ProviderTile provider={entry.provider} name={entry.name} group={entry.group} size={32} />
        <div className="flex min-w-0 flex-col gap-1">
          <DialogTitle className="font-sans text-base leading-[22px] tracking-normal">Connect {entry.name}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {only === "me"
              ? `Connect your own ${copy.yoursKind}. Each person here uses their own, so agents work as you.`
              : keyed
                ? `Whose account is it? ${entry.name} connects with ${keyCopy(entry.name).kind}.`
                : "Whose account is it? You can change who may use it later."}
          </DialogDescription>
        </div>
      </div>
      <div role="radiogroup" aria-label="Whose account" className="flex gap-3 px-5 pt-4">
        <OwnerCard
          checked={owner === "me"}
          onCheck={() => {
            // A name typed for the other owner's account doesn't carry over.
            if (owner !== "me") setName(null);
            setOwner("me");
          }}
          mark={
            <span className="flex size-9 items-center justify-center rounded-full bg-tint">
              <HugeiconsIcon icon={UserIcon} strokeWidth={1.6} aria-hidden className="size-5 text-tint-foreground" />
            </span>
          }
          title="Yours"
          line={copy.yours}
          points={[
            { icon: "check", text: "Only runs for you use it" },
            { icon: "check", text: "Anyone can add their own" },
          ]}
          sample={
            <>
              <span aria-hidden className="flex size-[22px] items-center justify-center rounded-full bg-tint text-[9px] font-semibold text-tint-foreground">
                {initials(me.name)}
              </span>
              <span className="text-xs font-medium text-foreground">{me.name}</span>
              <span className="text-xs text-muted-foreground">{copy.yoursKind}</span>
            </>
          }
        />
        {only === "me" ? null : (
          <OwnerCard
            checked={owner === "workspace"}
            disabled={!admin}
            onCheck={() => {
              if (owner !== "workspace") setName(null);
              setOwner("workspace");
            }}
            mark={<WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={32} className="size-9 rounded-lg" />}
            title={`${workspace.name}’s`}
            line={copy.shared}
            points={[
              { icon: "check", text: "Teams and folders you pick use it" },
              { icon: "shield", text: "Owners and admins only" },
            ]}
            sample={
              <>
                <ProviderTile provider={entry.provider} name={entry.name} group={entry.group} size={22} />
                <span className="text-xs font-medium text-foreground">{workspace.name}</span>
                <span className="text-xs text-muted-foreground">{copy.sharedKind}</span>
              </>
            }
          />
        )}
      </div>
      {owner === "workspace" ? (
        <div className="flex flex-col gap-2 px-5 pt-5">
          <label htmlFor={usedById} className="text-sm font-medium text-foreground">
            Who can use it
          </label>
          <UsedByField
            id={usedById}
            value={usedBy}
            workspaceId={workspace.id}
            invalid={missing && usedBy.length === 0}
            onChange={(next) => {
              setUsedBy(next);
              setMissing(false);
            }}
          />
          {missing && usedBy.length === 0 ? <FieldError>Pick at least one team folder or subfolder.</FieldError> : null}
        </div>
      ) : null}
      <AccountNameField
        className="px-5 pt-5"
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
      ) : (
        <div className="mx-5 mt-5 flex items-center gap-2.5 rounded-lg border border-border bg-sidebar px-4 py-3.5">
          <Step mark={<ProviderTile provider={entry.provider} name={entry.name} group={entry.group} size={28} />} text={`Sign in at ${entry.name}`} />
          <StepArrow />
          <Step
            mark={
              <span className="flex size-7 items-center justify-center rounded-[7px] border border-border bg-background">
                <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.8} aria-hidden className="size-4 text-foreground" />
              </span>
            }
            text={copy.pick}
          />
          <StepArrow />
          <Step
            mark={
              <span className="flex size-7 items-center justify-center rounded-[7px] bg-tint">
                <HugeiconsIcon icon={ArrowTurnBackwardIcon} strokeWidth={1.8} aria-hidden className="size-4 text-tint-foreground" />
              </span>
            }
            text="Back here"
          />
        </div>
      )}
      {problem ? <p className="px-5 pt-3 text-xs text-destructive">{problem}</p> : null}
      <div className="mt-5 flex items-center gap-2 rounded-b-xl border-t border-border bg-sidebar px-5 py-3">
        <HugeiconsIcon icon={LockIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">
          {keyed ? "The key goes to Otterflo Cloud only, never kept here." : `Otterflo never sees your ${entry.name} password.`}
        </span>
        <DialogClose render={<Button variant="outline" disabled={busy} />}>Cancel</DialogClose>
        {keyed ? (
          <Button loading={busy} shortcut="mod+enter" onClick={submit}>
            Connect
          </Button>
        ) : (
          <Button loading={busy} onClick={submit}>
            Continue to {entry.name}
            <OutMark />
          </Button>
        )}
      </div>
    </DialogContent>
  );
}

/**
 * A pasted key: the three steps in the provider, then the key, hidden with Show. Enter connects; a
 * refusal about the key shows under it.
 */
function KeyFields({
  entry,
  value,
  error,
  onChange,
  onSubmit,
}: {
  entry: CatalogEntry;
  value: string;
  error: string | null;
  onChange: (next: string) => void;
  onSubmit: () => void;
}) {
  const id = useId();
  const [revealed, setRevealed] = useState(false);
  const copy = keyCopy(entry.name);
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
      className="flex min-w-0 flex-col"
    >
      <div className="mx-5 mt-5 flex items-center gap-2.5 rounded-lg border border-border bg-sidebar px-4 py-3.5">
        <Step mark={<ProviderTile provider={entry.provider} name={entry.name} group={entry.group} size={28} />} text={copy.steps[0]} />
        <StepArrow />
        <Step
          mark={
            <span className="flex size-7 items-center justify-center rounded-[7px] border border-border bg-background">
              <HugeiconsIcon icon={Shield01Icon} strokeWidth={1.8} aria-hidden className="size-4 text-foreground" />
            </span>
          }
          text={copy.steps[1]}
        />
        <StepArrow />
        <Step
          mark={
            <span className="flex size-7 items-center justify-center rounded-[7px] bg-tint">
              <HugeiconsIcon icon={Key01Icon} strokeWidth={1.8} aria-hidden className="size-4 text-tint-foreground" />
            </span>
          }
          text={copy.steps[2]}
        />
      </div>
      <div className="flex flex-col gap-1.5 px-5 pt-4.5">
        <label htmlFor={id} className="text-sm font-medium text-foreground">
          {copy.label}
        </label>
        <InputGroup size="lg" className="h-8.5">
          <InputGroupInput
            id={id}
            autoFocus
            type={revealed ? "text" : "password"}
            autoComplete="new-password"
            spellCheck={false}
            placeholder={copy.placeholder}
            value={value}
            aria-invalid={error ? true : undefined}
            onChange={(event) => onChange(event.target.value)}
          />
          <InputGroupAddon align="end">
            <button
              type="button"
              aria-label={revealed ? "Hide the key" : "Show the key"}
              aria-pressed={revealed}
              onClick={() => setRevealed((shown) => !shown)}
              className="flex size-5 items-center justify-center rounded-sm outline-none hover:text-foreground focus-visible:text-foreground"
            >
              <HugeiconsIcon icon={revealed ? ViewIcon : ViewOffSlashIcon} strokeWidth={1.75} className="size-4" />
            </button>
          </InputGroupAddon>
        </InputGroup>
        {error ? <FieldError>{error}</FieldError> : <span className="text-xs text-muted-foreground">{copy.hint}</span>}
      </div>
      {/* Enter connects. */}
      <button type="submit" hidden aria-hidden tabIndex={-1} />
    </form>
  );
}

function OwnerCard({
  checked,
  disabled = false,
  onCheck,
  mark,
  title,
  line,
  points,
  sample,
}: {
  checked: boolean;
  disabled?: boolean;
  onCheck: () => void;
  mark: React.ReactNode;
  title: string;
  line: string;
  points: Array<{ icon: "check" | "shield"; text: string }>;
  sample: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      aria-disabled={disabled || undefined}
      onClick={() => !disabled && onCheck()}
      className={cn(
        "flex min-w-0 flex-1 basis-0 flex-col gap-3 rounded-lg border p-4 text-left outline-none transition-colors",
        checked ? "border-primary ring-3 ring-primary/14" : "border-border hover:border-border-focus focus-visible:border-border-focus",
        disabled && "cursor-not-allowed opacity-60 hover:border-border",
      )}
    >
      <span className="flex items-center justify-between">
        {mark}
        {checked ? (
          <span aria-hidden className="flex size-4.5 items-center justify-center rounded-full bg-primary">
            <span className="size-1.5 rounded-full bg-white" />
          </span>
        ) : (
          <span aria-hidden className="size-4.5 rounded-full border-[1.5px] border-border-focus" />
        )}
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="text-sm font-semibold text-foreground">{title}</span>
        <span className="text-xs text-muted-foreground">{line}</span>
      </span>
      <span className="flex flex-col gap-1.5">
        {points.map((point) => (
          <span key={point.text} className="flex items-center gap-2 text-xs text-foreground">
            <HugeiconsIcon
              icon={point.icon === "check" ? Tick02Icon : Shield01Icon}
              strokeWidth={2}
              aria-hidden
              className={cn("size-3.5 shrink-0", point.icon === "check" ? "text-success" : "text-muted-foreground")}
            />
            {point.text}
          </span>
        ))}
      </span>
      <span className="flex items-center gap-2 rounded-md bg-muted px-2.5 py-2">{sample}</span>
    </button>
  );
}

function Step({ mark, text }: { mark: React.ReactNode; text: string }) {
  return (
    <span className="flex min-w-0 flex-1 basis-0 items-center gap-2">
      {mark}
      <span className="truncate text-xs text-foreground">{text}</span>
    </span>
  );
}

function StepArrow() {
  return (
    <svg aria-hidden width="28" height="12" viewBox="0 0 40 12" className="shrink-0" fill="none" stroke="var(--color-border-focus)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 6H36M32 2L36 6L32 10" />
    </svg>
  );
}

// W121b: the wait, and its endings ------------------------------------------------------------

/** The small card: the provider in a ring, a title and a line, then its buttons. */
function WaitingCard({
  provider,
  title,
  line,
  spinning,
  badge,
  below,
  children,
}: {
  provider: Pick<CatalogEntry, "provider" | "name" | "group">;
  title: string;
  line: string;
  spinning: boolean;
  /** How it ended, marked on the stopped ring (W151). */
  badge?: EndingBadge;
  /** Shown between the line and the buttons (the admin's link). */
  below?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col items-center gap-3.5 px-5 pt-6 pb-5">
      <span className="relative flex size-14 items-center justify-center">
        <ProviderTile provider={provider.provider} name={provider.name} group={provider.group} size={36} />
        <svg aria-hidden width="56" height="56" viewBox="0 0 56 56" className="absolute inset-0" fill="none" strokeWidth="2.5">
          <circle cx="28" cy="28" r="26" stroke="var(--color-border)" />
          {spinning ? <path d="M28 2A26 26 0 0 1 54 28" stroke="var(--color-primary)" strokeLinecap="round" className="origin-center animate-spin [animation-duration:1.4s]" /> : null}
        </svg>
        {badge ? <RingBadge badge={badge} /> : null}
      </span>
      <span className="flex flex-col items-center gap-1 text-center">
        <span className="text-md font-semibold text-foreground">{title}</span>
        <span className="text-xs text-muted-foreground">{line}</span>
      </span>
      {below}
      {children ? <span className="flex gap-2">{children}</span> : null}
    </div>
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
    <DialogContent className="gap-0 p-0 sm:max-w-[300px]" showCloseButton={false}>
      <DialogTitle className="sr-only">Waiting for {provider.name}</DialogTitle>
      <WaitingCard
        provider={provider}
        title={`Waiting for ${provider.name}`}
        line={stale ? `Taking a while? Open ${provider.name} again to start over.` : `Finish in the ${provider.name} tab`}
        spinning
      >
        <Button variant="outline" size="sm" className="h-7.5 px-2.5" onClick={onOpenAgain} disabled={!flow.url}>
          Open {provider.name} again
          <OutMark className="text-muted-foreground" />
        </Button>
        <Button variant="ghost" size="sm" className="h-7.5 px-2.5 text-muted-foreground" onClick={onCancel}>
          Cancel
        </Button>
      </WaitingCard>
    </DialogContent>
  );
}

/**
 * Canceled at the provider, timed out, already connected here, or another account at a reconnect
 * (W151's suggested row): a title and a badge per ending, and its next step. Nothing was saved.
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
    <DialogContent className={cn("gap-0 p-0", ending.adminLink ? "sm:max-w-[340px]" : "sm:max-w-[300px]")} showCloseButton={false}>
      <DialogTitle className="sr-only">{ending.title}</DialogTitle>
      <WaitingCard provider={provider} title={ending.title} line={ending.line} spinning={false} badge={ending.badge} below={ending.adminLink ? <AdminLink link={ending.adminLink} /> : null}>
        {seeAccount ? (
          <Button variant="outline" size="sm" className="h-7.5 px-2.5" onClick={() => onSeeAccount(seeAccount)}>
            See the account
          </Button>
        ) : ending.tryAgain ? (
          <Button variant="outline" size="sm" className="h-7.5 px-2.5" onClick={onTryAgain}>
            Try again
          </Button>
        ) : null}
        <Button variant="ghost" size="sm" className="h-7.5 px-2.5 text-muted-foreground" onClick={onClose}>
          Close
        </Button>
      </WaitingCard>
    </DialogContent>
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
      <div className="flex w-full min-w-0 items-center gap-2 rounded-lg border border-border bg-sidebar py-1.5 pr-1.5 pl-2.5">
        <HugeiconsIcon icon={Link01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-xs text-foreground" title={link}>
          {adminLinkLabel(link)}
        </span>
        <Button variant="outline" size="sm" className="h-6.5 shrink-0 px-2" onClick={copy}>
          {copied ? "Copied" : "Copy link"}
        </Button>
      </div>
      <a href={link} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
        You’re the admin? Open it
        <OutMark className="text-link" />
      </a>
    </div>
  );
}

/** W151's mark at the ring's lower right: 20 round, a 1.5 line. */
function RingBadge({ badge }: { badge: EndingBadge }) {
  const frame = "absolute top-9.5 left-9.5 flex size-5 items-center justify-center rounded-full border-[1.5px]";
  switch (badge) {
    case "already":
      return (
        <span data-badge={badge} className={cn(frame, "border-background bg-success")}>
          <svg aria-hidden width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12.5L10 17L19 7" />
          </svg>
        </span>
      );
    case "expired":
      return (
        <span data-badge={badge} className={cn(frame, "border-warning bg-background")}>
          <svg aria-hidden width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--color-warning)" strokeWidth="2.5" strokeLinecap="round">
            <circle cx="12" cy="12" r="8" />
            <path d="M12 8V12L14.5 13.5" />
          </svg>
        </span>
      );
    case "admin":
      return (
        <span data-badge={badge} className={cn(frame, "border-warning bg-background")}>
          <svg aria-hidden width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--color-warning)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3L19 6V11.5C19 15.6 16 19 12 21C8 19 5 15.6 5 11.5V6L12 3Z" />
            <path d="M9.5 12L11.3 13.8L14.8 10.2" />
          </svg>
        </span>
      );
    case "different":
      return (
        <span data-badge={badge} className={cn(frame, "border-destructive bg-background")}>
          <svg aria-hidden width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--color-destructive)" strokeWidth="2.5" strokeLinecap="round">
            <circle cx="12" cy="8.5" r="3.5" />
            <path d="M5.5 19.5C6.3 16.5 8.9 14.8 12 14.8C15.1 14.8 17.7 16.5 18.5 19.5" />
          </svg>
        </span>
      );
    default:
      return (
        <span data-badge={badge} className={cn(frame, badge === "canceled" ? "border-border-focus bg-background" : "border-destructive bg-background")}>
          <svg aria-hidden width="10" height="10" viewBox="0 0 24 24" fill="none" stroke={badge === "canceled" ? "var(--color-muted-foreground)" : "var(--color-destructive)"} strokeWidth="3" strokeLinecap="round">
            <path d="M18 6L6 18M6 6L18 18" />
          </svg>
        </span>
      );
  }
}

// W121c: connected, what agents may do ----------------------------------------------------------

function Connected({ accountId, onClose }: { accountId: string; onClose: () => void }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const account = useQuery(accountQuery(accountId));
  if (!account.data) {
    return (
      <DialogContent className="gap-0 p-0 sm:max-w-[300px]" showCloseButton={false}>
        <DialogTitle className="sr-only">Connected</DialogTitle>
        <div className="flex h-40 items-center justify-center text-xs text-muted-foreground">{account.isError ? "Connected. Its rules didn’t load." : "Connected"}</div>
      </DialogContent>
    );
  }
  return <ConnectedView account={account.data} workspaceId={workspace.id} onClose={onClose} onSeeAccount={() => {
    onClose();
    void navigate(at.pluginAccount(account.data));
  }} />;
}

export function ConnectedView({
  account,
  workspaceId,
  onClose,
  onSeeAccount,
}: {
  account: Account;
  workspaceId: string;
  onClose: () => void;
  onSeeAccount: () => void;
}) {
  const own = account.owner.kind === "person";
  return (
    <DialogContent className="gap-0 p-0 sm:max-w-[600px]">
      <div className="flex items-start gap-3 px-5 pt-5 pb-1 pr-12">
        <ConnectedTile provider={account.provider} name={account.providerName} group={account.group} />
        <div className="flex min-w-0 flex-col gap-1">
          <DialogTitle className="font-sans text-base leading-[22px] tracking-normal">{account.name} is connected</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {providerLine(account.providerName, account.accountKind)} · {account.handle} · {own ? "only runs for you" : usedByLine(account.usedBy)}
          </DialogDescription>
        </div>
      </div>
      <div className="flex flex-col gap-2 px-5 pt-4">
        <AbilitiesHeading />
        <AbilityRows account={account} workspaceId={workspaceId} />
      </div>
      {own ? null : <UsedByRow account={account} workspaceId={workspaceId} />}
      <div className="mt-5 flex items-center gap-2 rounded-b-xl border-t border-border bg-sidebar px-5 py-3">
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">Same rules for every agent and routine.</span>
        <Button variant="outline" onClick={onSeeAccount}>
          See the account
        </Button>
        <Button onClick={onClose}>Done</Button>
      </div>
    </DialogContent>
  );
}

/** "Used by [Marketing] … Change": Change opens the picker, and each pick saves. */
function UsedByRow({ account, workspaceId }: { account: Account; workspaceId: string }) {
  const update = useUpdateAccount(workspaceId);
  const { choices, teamOf } = useUsedByChoices(workspaceId);
  const value = account.usedBy ?? [];
  const save = (next: UsedByEntry[]) =>
    update.mutate(
      { accountId: account.id, patch: { usedBy: next.map(({ teamId, folder }) => ({ teamId, folder })) } },
      { onError: (error) => toast.error("Couldn't change who can use it", { description: error instanceof Error ? error.message : undefined }) },
    );
  return (
    <div className="mx-5 mt-4 flex flex-wrap items-center gap-2.5 rounded-lg border border-border bg-sidebar px-3.5 py-3">
      <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="text-xs text-muted-foreground">Used by</span>
      {value.map((entry) => (
        <TeamChip key={`${entry.teamId}:${entry.folder ?? ""}`} entry={entry} team={teamOf(entry.teamId)} className="border border-border bg-background pr-2" />
      ))}
      <span className="flex-1" />
      {account.canManage ? (
        <UsedByMenu
          value={value}
          choices={choices}
          align="end"
          onToggle={(entry) => save(toggleEntry(value, entry))}
          trigger={
            <button type="button" disabled={update.isPending} className="text-xs font-medium text-link outline-none hover:underline focus-visible:underline disabled:opacity-50">
              Change
            </button>
          }
        />
      ) : null}
    </div>
  );
}
