import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { FactList } from "@otterflo/ui/components/fact-list";
import { IconSlot } from "@otterflo/ui/components/icon-slot";
import { useKbdPlatform } from "@otterflo/ui/components/kbd";
import { PageBody, ThingHead } from "@otterflo/ui/components/page-body";
import { HeaderButton } from "@otterflo/ui/components/page-header";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { AiChat02Icon, Delete02Icon, HugeiconsIcon, LockIcon, Login03Icon, RefreshIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { useHistoryState, useThingHistory } from "@/features/changes/use-thing-history";
import { LoadingRows } from "@/features/tools/loading-rows";
import { NEW_CHAT_KEY, PageKey, useInNewChat } from "@/features/tools/new-chat-key";
import { DidNotLoad, ToolPage } from "@/features/tools/tool-page";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { failureText } from "@/lib/http/failure-text";
import { at, idFromSlug } from "@/lib/links";
import { useNow } from "@/lib/use-now";
import { AccountLine, ChangedTime, RulesChangeHead } from "../account-history";
import { Fold, MissingPlugin, Notice } from "../discover/page-bits";
import { accountEntries, rulesKey, toolMark } from "../rule-changes";
import { teamWords } from "../sharing";
import type { Rule, UsedByEntry } from "../types";
import { toggleEntry, USED_BY_MENU, UsedByItems, UsedByList, useUsedByChoices, whoIcon } from "../used-by";
import { SecretInput } from "../window-parts";
import { mcpKeys, mcpServerQuery, mcpServersApi, useDecideServer, useRefreshTools, useRemoveServer, useReviewTools, useUpdateServer } from "./api";
import { ReviewToolsDialog } from "./review-dialog";
import { CustomServerTile } from "./server-tile";
import { isSignedIn, useServerSignIn } from "./sign-in";
import { ToolGroups } from "./tool-list";
import { changeBanner, heldOf, isPending, savesOf, serverLines, sharingWords, shownRule, signedInWords, toolCount, undoTools } from "./tools";
import type { McpServerPage } from "./types";

const icon = (of: IconSvgElement) => <HugeiconsIcon icon={of} strokeWidth={1.5} aria-hidden />;

const failed = (what: string) => (error: unknown) => toast.error(what, { description: failureText(error, "Try again in a moment.") });

const upper = (text: string) => text.replace(/^./, (first) => first.toUpperCase());

/** A plugin the workspace added itself: what agents may do with each of its tools, what changed about them, and who can use it. */
export function CustomServerPage() {
  const params = useParams({ strict: false }) as { server?: string };
  const serverId = idFromSlug(params.server) ?? params.server ?? "";
  const page = useQuery({ ...mcpServerQuery(serverId), enabled: !!serverId });

  if (!serverId || isApiError(page.error, "not_found") || isApiError(page.error, "forbidden")) return <MissingPlugin />;
  if (page.data) return <ServerView key={page.data.server.id} page={page.data} />;
  if (page.isError) {
    return (
      <ToolPage places={[]}>
        <DidNotLoad icon={<CustomServerTile size={48} />} title="This plugin didn’t load" error={page.error} onRetry={() => void page.refetch()} />
      </ToolPage>
    );
  }
  return (
    <ToolPage places={[]}>
      <PageBody aria-busy="true">
        <div className="flex items-center gap-4">
          <CustomServerTile size={56} />
          <span className="flex flex-col gap-3">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-2.5 w-64" />
          </span>
        </div>
        <LoadingRows label="Loading the plugin" className="mt-8" />
      </PageBody>
    </ToolPage>
  );
}

/** What changed about its tools' rules, which the header's clock opens in the chat's place. */
function useServerHistory({ server, tools, ruleChanges }: McpServerPage) {
  const { me } = useActiveWorkspace();
  const state = useHistoryState(server.id);
  const lines = useMemo(() => serverLines(ruleChanges ?? [], tools), [ruleChanges, tools]);
  const changes = useMemo(() => accountEntries({ lines, uses: [], older: false }, me.user.id), [lines, me.user.id]);
  const { change, onBack } = useThingHistory(state, {
    history: { changes, failed: false, retry: () => undefined, more: null, readingMore: false },
    line: AccountLine,
    empty: "Nobody has changed its rules yet.",
  });
  return { state, lines, change, onBack };
}

function ServerView({ page }: { page: McpServerPage }) {
  const { workspace, me } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const now = useNow(60_000);
  const title = useId();
  const { server, tools } = page;
  const canReview = page.canReview ?? page.canManage;
  const update = useUpdateServer(workspace.id);
  const review = useReviewTools(workspace.id);
  const signIn = useServerSignIn(workspace.id, (fresh) => {
    queryClient.setQueryData(mcpKeys.server(server.id), fresh);
    toast.success(`Signed in to ${server.name}`);
  });
  const { state, lines, change, onBack } = useServerHistory(page);
  const [reviewing, setReviewing] = useState(false);
  const [removing, setRemoving] = useState(false);

  const active = server.status === "active";
  // Shared: one sign-in, the team's, made by whoever manages it. Else the reader's own.
  const maySignIn = active && server.auth !== "none" && (server.sharing !== "shared" || page.canManage);
  const usable = active && (server.auth === "none" || isSignedIn(page));
  const busy = update.isPending || review.isPending;

  const save = async (picks: Record<string, Rule>) => {
    const { set, review: reviews } = savesOf(picks, tools);
    try {
      if (Object.keys(set).length) await update.mutateAsync({ serverId: server.id, patch: { toolRules: set } });
      if (Object.keys(reviews).length) await review.mutateAsync({ serverId: server.id, tools: reviews });
    } catch (error) {
      failed("Couldn’t change the rule")(error);
    }
  };
  const setUsedBy = (next: UsedByEntry[]) =>
    update.mutate({ serverId: server.id, patch: { usedBy: next.map(({ teamId, folder }) => ({ teamId, folder })) } }, { onError: failed("Couldn’t change who can use it") });

  // A change of rules is shown at the rules, which are at the page's beginning.
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (change) body.current?.scrollTo({ top: 0 });
  }, [change?.key]);

  const back = change && page.canManage ? undoTools(change.rules, tools, canReview) : null;
  const waiting = active ? changeBanner(server.name, tools) : null;
  const changedAt = page.changedAt;
  const marks = { picked: change?.at ?? null, viewerId: me.user.id, now };
  const by = server.createdBy ? (server.createdBy.userId === me.user.id ? "you" : server.createdBy.name) : null;
  return (
    <ToolPage
      places={[{ icon: <CustomServerTile size={16} />, label: server.name }]}
      actions={
        <>
          {changedAt ? (
            <ChangedTime
              at={changedAt}
              by={page.ruleChanges?.find((line) => line.at === changedAt)?.by}
              viewerId={me.user.id}
              open={state.open}
              onClick={() => (state.open ? state.close() : state.show(rulesKey(changedAt)))}
            />
          ) : null}
          <ServerMenu page={page} usable={usable} onSignIn={maySignIn && server.auth === "oauth" && page.myConnection ? () => void signIn.start(server.id) : null} onRemove={() => setRemoving(true)} />
        </>
      }
    >
      <PageBody ref={body}>
        {change ? <RulesChangeHead change={change} onBack={onBack} busy={busy} onUndo={back ? () => void save(back) : null} /> : null}
        <ThingHead picture={<CustomServerTile size={56} />} name={server.name} action={<WhoUsesIt page={page} onChange={setUsedBy} />}>
          <span>{server.url.replace(/^https?:\/\//, "")}</span>
          {by ? <span>Added by {by}</span> : null}
        </ThingHead>
        <Standing page={page} maySignIn={maySignIn} signIn={signIn} />
        {waiting ? (
          <Notice
            action={
              canReview ? (
                // One filled button at a time: first the sign-in, without which agents can't use any tool.
                <Button variant={usable ? "default" : "outline"} onClick={() => setReviewing(true)}>
                  Review {toolCount(waiting.count)}
                </Button>
              ) : null
            }
          >
            <span className="font-medium">{waiting.title}.</span> <span className="text-muted-foreground">{waiting.line}</span>
          </Notice>
        ) : null}
        <div className="mt-6 flex min-w-0 flex-col gap-6">
          <section aria-labelledby={title} className="flex min-w-0 flex-col">
            <SectionTitle id={title}>What agents can do</SectionTitle>
            {tools.length ? (
              <ToolGroups
                tools={tools}
                readOnly={!page.canManage}
                canReview={canReview}
                busy={busy}
                all={Boolean(change)}
                markOf={(tool) => (isPending(tool) ? null : toolMark({ api: tool.name, ability: "", own: true, rule: shownRule(tool), held: heldOf(tool) }, lines, marks))}
                onPick={(tool, rule) => void save({ [tool.name]: rule })}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                {server.auth === "oauth" && !page.myConnection
                  ? `${server.name} lists its tools after a sign-in. They show here when the first person signs in, blocked until an owner or admin has looked.`
                  : `${server.name} lists no tools yet.`}
              </p>
            )}
          </section>
          <div className="flex min-w-0 flex-col">
            {server.sharing === "only_me" ? null : (
              <Fold label="Who can use it">
                <UsedByList value={server.usedBy ?? []} workspaceId={workspace.id} canManage={page.canManage} busy={update.isPending} onChange={setUsedBy} />
              </Fold>
            )}
            <Fold label="Details">
              <FactList
                rows={[
                  { label: "Address", value: <span className="wrap-anywhere select-text">{server.url}</span> },
                  { label: "Sign-in", value: server.auth === "none" ? "It needs none" : upper(sharingWords(server.sharing)) },
                  { label: "You", value: page.myConnection?.handle && server.sharing !== "shared" ? `Signed in as ${page.myConnection.handle}` : null },
                  { label: "Signed in", value: signedInWords(page) },
                ]}
              />
            </Fold>
          </div>
        </div>
      </PageBody>
      <ReviewToolsDialog page={page} workspaceId={workspace.id} open={reviewing} onClose={() => setReviewing(false)} />
      <RemoveDialog page={page} open={removing} onClose={() => setRemoving(false)} />
    </ToolPage>
  );
}

function ServerMenu({ page, usable, onSignIn, onRemove }: { page: McpServerPage; usable: boolean; onSignIn: (() => void) | null; onRemove: () => void }) {
  const { workspace } = useActiveWorkspace();
  const { server } = page;
  const platform = useKbdPlatform();
  const refresh = useRefreshTools(workspace.id);
  const inNewChat = useInNewChat(`Use ${server.name} to `);
  return (
    <>
      {usable ? <PageKey keys={NEW_CHAT_KEY} onPress={inNewChat} /> : null}
      <DropdownMenu>
        <DropdownMenuTrigger render={<HeaderButton label="More" />} />
        <DropdownMenuContent align="end" className="min-w-56">
          {usable ? (
            <DropdownMenuItem onClick={inNewChat}>
              {icon(AiChat02Icon)}
              Use in a new chat
              <DropdownMenuShortcut>{formatShortcut(NEW_CHAT_KEY, platform)}</DropdownMenuShortcut>
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            disabled={refresh.isPending || server.status !== "active"}
            onClick={() => refresh.mutate(server.id, { onSuccess: () => toast.success("Tools listed again"), onError: failed("Couldn’t list its tools") })}
          >
            {icon(RefreshIcon)}
            Refresh tools
          </DropdownMenuItem>
          {onSignIn ? (
            <DropdownMenuItem onClick={onSignIn}>
              {icon(Login03Icon)}
              Sign in again
            </DropdownMenuItem>
          ) : null}
          {page.canManage ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={onRemove}>
                {icon(Delete02Icon)}
                Remove
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

/** Who can use it, at the right of its name, and the menu that changes it for who may. */
function WhoUsesIt({ page: { server, canManage }, onChange }: { page: McpServerPage; onChange: (next: UsedByEntry[]) => void }) {
  const { workspace, me } = useActiveWorkspace();
  const { choices, teamOf, teams } = useUsedByChoices(workspace.id);
  if (!teams) return <Skeleton className="h-8 w-36 rounded-[7px]" />;
  const usedBy = server.usedBy ?? [];
  const own = server.sharing === "only_me";
  const words = teamWords(usedBy, teams);
  const by = own ? LockIcon : whoIcon(words, teamOf);
  if (own || !canManage) {
    return (
      <span className="flex min-w-0 items-center gap-[7px] text-sm text-muted-foreground">
        <IconSlot icon={by} size={14} />
        <span className="min-w-0 truncate">{own ? (server.ownerUserId && server.ownerUserId !== me.user.id ? "Only its owner" : "Only you") : words.text}</span>
      </span>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <ChoiceButton size="lg" icon={by}>
            {words.text}
          </ChoiceButton>
        }
      />
      <DropdownMenuContent align="end" className={USED_BY_MENU}>
        <UsedByItems value={usedBy} choices={choices} onToggle={(entry) => onChange(toggleEntry(usedBy, entry))} keepsOne />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Why agents can't use it now, and the one thing that helps. Nothing while all is well. */
function Standing({ page, maySignIn, signIn }: { page: McpServerPage; maySignIn: boolean; signIn: ReturnType<typeof useServerSignIn> }) {
  const { workspace } = useActiveWorkspace();
  const decide = useDecideServer(workspace.id);
  const { server, myConnection } = page;
  const { name } = server;
  if (server.status === "declined") return <Notice>An owner or admin declined it, so agents can’t use it.</Notice>;
  if (server.status === "pending_approval") {
    if (workspace.role === "member") return <Notice>Your workspace allows only approved plugins. Agents can use {name} once an owner or admin approves it.</Notice>;
    const answer = (decision: "approve" | "decline") =>
      decide.mutate(
        { serverId: server.id, decision },
        { onSuccess: () => toast.success(decision === "approve" ? `${name} is approved` : "Declined"), onError: failed(decision === "approve" ? "Couldn’t approve it" : "Couldn’t decline it") },
      );
    return (
      <Notice
        action={
          <span className="flex items-center gap-1.5">
            <Button variant="ghost" disabled={decide.isPending} onClick={() => answer("decline")}>
              Decline
            </Button>
            <Button disabled={decide.isPending} onClick={() => answer("approve")}>
              Approve
            </Button>
          </span>
        }
      >
        {server.createdBy?.name ?? "Someone"} asked for it. Agents can use it once you approve it.
      </Notice>
    );
  }
  if (server.auth === "none" || isSignedIn(page)) return null;
  const again = Boolean(myConnection);
  if (!maySignIn) return <Notice broken={again}>{again ? `Its sign-in ended. Ask whoever added ${name}, or an owner or admin, to sign in again.` : `Nobody has signed in to ${name} yet, so agents can’t use it.`}</Notice>;
  if (server.auth === "key") return <KeyForm name={name} serverId={server.id} workspaceId={workspace.id} />;
  if (signIn.waiting) {
    return (
      <Notice
        action={
          <span className="flex items-center gap-1.5">
            <Button variant="ghost" onClick={signIn.cancel}>
              Cancel
            </Button>
            <Button variant="outline" onClick={signIn.reopen}>
              {signIn.blocked ? "Open the sign-in" : "Open it again"}
            </Button>
          </span>
        }
      >
        <span role="status">Finish signing in to {name} in the other tab.</span>
      </Notice>
    );
  }
  return (
    <Notice
      broken={again || Boolean(signIn.error)}
      action={
        <Button loading={signIn.starting} onClick={() => void signIn.start(server.id)}>
          {again ? "Sign in again" : `Sign in to ${name}`}
        </Button>
      }
    >
      {signIn.error ?? (signIn.timedOut ? "No sign-in came back. Try it once more." : again ? `${name} needs you to sign in again before agents can use it.` : "Agents can’t use it for you until you sign in.")}
    </Notice>
  );
}

/** A server that takes a key, for someone who hasn't given theirs. */
function KeyForm({ name, serverId, workspaceId }: { name: string; serverId: string; workspaceId: string }) {
  const queryClient = useQueryClient();
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!key.trim()) return;
    setSaving(true);
    try {
      await mcpServersApi.connect(serverId, key.trim());
      setKey("");
      toast.success(`Connected to ${name}`);
      void queryClient.invalidateQueries({ queryKey: mcpKeys.server(serverId) });
      void queryClient.invalidateQueries({ queryKey: mcpKeys.list(workspaceId), exact: true });
    } catch (error) {
      failed("That key didn’t work")(error);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form
      aria-label={`The key for ${name}`}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Notice
        action={
          <span className="flex min-w-0 flex-[1_1_260px] items-center gap-2">
            <SecretInput what="the key" aria-label="Key" value={key} placeholder="Paste the key" onChange={(event) => setKey(event.target.value)} />
            <Button type="submit" loading={saving} disabled={!key.trim()}>
              Connect
            </Button>
          </span>
        }
      >
        {name} takes a key before agents can use it.
      </Notice>
    </form>
  );
}

function RemoveDialog({ page: { server }, open, onClose }: { page: McpServerPage; open: boolean; onClose: () => void }): ReactNode {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const remove = useRemoveServer(workspace.id);
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {server.name}?</AlertDialogTitle>
          <AlertDialogDescription>Agents stop using it now, and everyone’s sign-ins to it are deleted.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button
            variant="destructive"
            shortcut="mod+backspace"
            loading={remove.isPending}
            onClick={() =>
              remove.mutate(server.id, {
                onSuccess: () => {
                  onClose();
                  toast.success(`Removed ${server.name}`);
                  void navigate({ ...at.plugins(), search: {} });
                },
                onError: failed("Couldn’t remove it"),
              })
            }
          >
            Remove
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
