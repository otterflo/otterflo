import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Alert02Icon, Delete02Icon, HugeiconsIcon, MoreHorizontalIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at, idFromSlug } from "@/lib/links";
import { startNewChatWith } from "@/features/chats/new-chat-text";
import { DiscoverBody, PluginsCrumbs } from "../discover/page-bits";
import { KindBadge } from "../kind-badge";
import type { Rule } from "../types";
import { UsedByList } from "../used-by";
import { mcpServerQuery, mcpServersApi, mcpKeys, useRefreshTools, useRemoveServer, useReviewTools, useUpdateServer } from "./api";
import { ReviewToolsDialog } from "./review-dialog";
import { CustomServerTile } from "./server-tile";
import { isSignedIn, useServerSignIn } from "./sign-in";
import { ToolList } from "./tool-list";
import { changeBanner, isPending, serverChatText, serverFacts, serverStatus } from "./tools";
import type { McpServerPage } from "./types";

/**
 * A custom plugin's page (P22): its plug tile, name and Custom badge, its URL, a line with whether
 * the caller is signed in, how it is shared and who added it; Use in a chat (or Sign in) and its
 * menu; the "changed its tools" banner with Review (owners and admins); every tool with what it does
 * and its rule; who uses it; Remove. Address: `/plugins/custom/{name}-{id}`.
 */
export function CustomServerPage() {
  const { workspace, me } = useActiveWorkspace();
  const params = useParams({ strict: false }) as { server?: string };
  const serverId = idFromSlug(params.server) ?? params.server ?? "";
  const page = useQuery({ ...mcpServerQuery(serverId), enabled: !!serverId });

  if (page.isError || !serverId) {
    const missing = !serverId || isApiError(page.error, "not_found") || isApiError(page.error, "forbidden");
    return (
      <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <PluginsCrumbs trail={[{ label: "Custom plugin" }]} />
        <DiscoverBody>
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            {missing ? "This plugin isn’t here, or you can’t see it." : "Can’t load this plugin."}
            {missing ? (
              <Link {...at.plugins()} search={{}} className="font-medium text-primary">
                Back to Plugins
              </Link>
            ) : (
              <Button size="sm" variant="outline" onClick={() => void page.refetch()}>
                Try again
              </Button>
            )}
          </div>
        </DiscoverBody>
      </ShortcutScope>
    );
  }

  return (
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <PluginsCrumbs trail={[{ label: page.data?.server.name ?? "" }]} />
      <DiscoverBody>{page.data ? <ServerSections page={page.data} workspaceId={workspace.id} viewerId={me.user.id} /> : <ServerSkeleton />}</DiscoverBody>
    </ShortcutScope>
  );
}

/** The page's sections, for a server that loaded. Exported for the tests. */
export function ServerSections({ page, workspaceId, viewerId }: { page: McpServerPage; workspaceId: string; viewerId: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { server } = page;
  const update = useUpdateServer(workspaceId);
  const review = useReviewTools(workspaceId);
  const refresh = useRefreshTools(workspaceId);
  const remove = useRemoveServer(workspaceId);
  const signIn = useServerSignIn(workspaceId, (fresh) => {
    queryClient.setQueryData(mcpKeys.server(server.id), fresh);
    toast.success(`Signed in to ${server.name}`);
  });
  const [reviewing, setReviewing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const status = serverStatus(page);
  const facts = serverFacts(page, viewerId);
  const banner = changeBanner(server.name, page.tools);
  const active = server.status === "active";
  const signedIn = server.auth === "none" || isSignedIn(page);
  // Shared: one sign-in, the team's, made by whoever manages it. Each person and only me: the caller's own.
  const maySignIn = active && server.auth !== "none" && (server.sharing !== "shared" || page.canManage);
  const rules = Object.fromEntries(page.tools.map((tool) => [tool.name, tool.rule]));
  const busy = update.isPending || review.isPending;

  const pick = (name: string, rule: Rule) => {
    const tool = page.tools.find((one) => one.name === name);
    if (!tool || rule === tool.rule) return;
    const onError = (error: unknown) => toast.error("Couldn’t change the rule", { description: error instanceof Error ? error.message : undefined });
    // A rule picked for a waiting tool reviews that tool.
    if (isPending(tool)) review.mutate({ serverId: server.id, tools: { [name]: rule } }, { onError });
    else update.mutate({ serverId: server.id, patch: { toolRules: { [name]: rule } } }, { onError });
  };

  return (
    <>
      <header className="flex min-w-0 items-center gap-4">
        <CustomServerTile size={52} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-[26px] leading-8 font-semibold tracking-[-0.02em] text-foreground">{server.name}</h1>
            <KindBadge kind="custom" />
          </div>
          <p title={server.url} className="truncate font-mono text-xs text-muted-foreground">
            {server.url}
          </p>
          <p className="flex min-w-0 items-center gap-1.5 pt-0.5 text-[12px] leading-4">
            <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", status.tone === "success" ? "bg-success" : status.tone === "warning" ? "bg-warning" : "bg-muted-foreground/50")} />
            <span className={cn("shrink-0 font-medium", status.tone === "success" ? "text-success" : status.tone === "warning" ? "text-warning" : "text-muted-foreground")}>{status.text}</span>
            <span className="truncate text-muted-foreground">· {facts.join(" · ")}</span>
          </p>
        </div>
        {active && signedIn ? (
          <Button
            variant="outline"
            className="shrink-0"
            onClick={() => {
              startNewChatWith(serverChatText(server));
              void navigate(at.chats());
            }}
          >
            Use in a chat
          </Button>
        ) : maySignIn && server.auth === "oauth" ? (
          <Button className="shrink-0" loading={signIn.starting} disabled={signIn.waiting} onClick={() => void signIn.start(server.id)}>
            {signIn.waiting ? `Waiting for ${server.name}…` : page.myConnection ? "Sign in again" : `Sign in to ${server.name}`}
          </Button>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="More" className="shrink-0" />}>
            <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.5} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem
              disabled={refresh.isPending || !active}
              onClick={() =>
                refresh.mutate(server.id, {
                  onSuccess: () => toast.success("Tools listed again"),
                  onError: (error) => toast.error("Couldn’t list its tools", { description: error instanceof Error ? error.message : undefined }),
                })
              }
            >
              Refresh tools
            </DropdownMenuItem>
            {maySignIn && server.auth === "oauth" && page.myConnection ? <DropdownMenuItem onClick={() => void signIn.start(server.id)}>Sign in again</DropdownMenuItem> : null}
            {page.canManage ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={() => setRemoving(true)}>
                  Remove
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      {signIn.waiting ? (
        <p role="status" className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          Finish signing in to {server.name} in the other tab.
          <button type="button" className="font-medium text-link outline-none hover:underline focus-visible:underline" onClick={signIn.reopen}>
            {signIn.blocked ? "Open the sign-in" : "Open it again"}
          </button>
        </p>
      ) : null}
      {signIn.error ? <p className="text-xs text-destructive">{signIn.error}</p> : null}

      {server.status === "pending_approval" ? (
        <Notice title="Waiting for an owner or admin" line={`${workspaceIsApproved} Agents can use ${server.name} once they approve it.`} />
      ) : server.status === "declined" ? (
        <Notice title="Declined" line={`An owner or admin declined ${server.name}. Agents can’t use it.`} />
      ) : null}

      {banner ? (
        <section aria-label={banner.title} className="flex flex-wrap items-center gap-3 rounded-[10px] border border-warning/25 bg-warning/8 px-4 py-3">
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 text-warning" />
          <div className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
            <h2 className="text-sm font-medium text-foreground">{banner.title}</h2>
            <p className="text-xs text-muted-foreground">{banner.line}</p>
          </div>
          {page.canManage ? (
            <Button className="shrink-0" onClick={() => setReviewing(true)}>
              Review {banner.count} {banner.count === 1 ? "tool" : "tools"}
            </Button>
          ) : null}
        </section>
      ) : null}

      {active && server.auth === "key" && !page.myConnection && server.sharing !== "shared" ? <KeyConnect name={server.name} serverId={server.id} workspaceId={workspaceId} /> : null}

      <section aria-label="What agents can do" className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="min-w-0 flex-1 text-sm font-medium text-foreground">
            What agents can do · {page.tools.length.toLocaleString("en-US")} {page.tools.length === 1 ? "tool" : "tools"}
          </h2>
          {!page.canManage ? <span className="text-xs text-muted-foreground">Owners and admins change the rules</span> : null}
        </div>
        {page.tools.length ? (
          <ToolList tools={page.tools} rules={rules} canManage={page.canManage} busy={busy} onPick={(tool, rule) => pick(tool.name, rule)} />
        ) : (
          <p className="rounded-[10px] border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
            {server.auth === "oauth" && !page.myConnection
              ? `${server.name} lists its tools after a sign-in. They show here when the first person signs in, off until an owner or admin reviews them.`
              : `${server.name} lists no tools yet.`}
          </p>
        )}
      </section>

      <section aria-label="Connection" className="flex min-w-0 flex-col gap-3 @4xl:flex-row @4xl:items-start">
        {server.sharing !== "only_me" ? (
          <div className="flex min-w-0 flex-1 basis-0 flex-col gap-2">
            <h2 className="text-md font-semibold tracking-[-0.015em] text-foreground">Who uses it</h2>
            <UsedByList
              value={server.usedBy ?? []}
              workspaceId={workspaceId}
              canManage={page.canManage}
              busy={update.isPending}
              onChange={(next) =>
                update.mutate(
                  { serverId: server.id, patch: { usedBy: next.map(({ teamId, folder }) => ({ teamId, folder })) } },
                  { onError: (error) => toast.error("Couldn’t change who uses it", { description: error instanceof Error ? error.message : undefined }) },
                )
              }
            />
          </div>
        ) : null}
        {page.canManage ? (
          <div className="flex min-w-0 flex-1 basis-0 items-center gap-4 rounded-[10px] border border-border p-4 @4xl:mt-7">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <h2 className="truncate text-sm font-semibold text-foreground">Remove {server.name}</h2>
              <p className="text-xs text-muted-foreground">Agents stop using it now, and everyone’s sign-ins to it are deleted.</p>
            </div>
            <Button variant="outline" className="border-destructive/25 text-destructive hover:bg-destructive/8" onClick={() => setRemoving(true)}>
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.8} data-icon="inline-start" className="size-3.5" />
              Remove
            </Button>
          </div>
        ) : null}
      </section>

      <ReviewToolsDialog page={page} workspaceId={workspaceId} open={reviewing} onClose={() => setReviewing(false)} />
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {server.name}?</AlertDialogTitle>
            <AlertDialogDescription>Agents stop using it now, and everyone’s sign-ins to it are deleted.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              loading={remove.isPending}
              onClick={() =>
                remove.mutate(server.id, {
                  onSuccess: () => {
                    setRemoving(false);
                    toast.success(`Removed ${server.name}`);
                    void navigate({ ...at.plugins(), search: {} });
                  },
                  onError: (error) => toast.error("Couldn’t remove it", { description: error instanceof Error ? error.message : undefined }),
                })
              }
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

const workspaceIsApproved = "Your workspace allows only approved plugins.";

function Notice({ title, line }: { title: string; line: string }) {
  return (
    <section aria-label={title} className="flex flex-col gap-0.5 rounded-[10px] border border-border bg-sidebar px-4 py-3">
      <h2 className="text-sm font-medium text-foreground">{title}</h2>
      <p className="text-xs text-muted-foreground">{line}</p>
    </section>
  );
}

/** A server that takes a key, for someone who hasn't given theirs: paste it once. */
function KeyConnect({ name, serverId, workspaceId }: { name: string; serverId: string; workspaceId: string }) {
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
      toast.error("That key didn’t work", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setSaving(false);
    }
  };
  return (
    <form
      aria-label={`Your key for ${name}`}
      className="flex flex-wrap items-center gap-3 rounded-[10px] border border-border px-4 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <p className="min-w-0 flex-1 basis-64 text-sm text-foreground">{name} takes a key. Paste yours, and agents working for you use it.</p>
      <Input type="password" autoComplete="off" aria-label="Key" value={key} placeholder="Your key" onChange={(event) => setKey(event.target.value)} className="w-64" />
      <Button type="submit" loading={saving} disabled={!key.trim()}>
        Connect
      </Button>
    </form>
  );
}

function ServerSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-6">
      <div className="flex items-center gap-4">
        <Skeleton className="size-[52px] rounded-xl" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-3 w-72" />
        </div>
      </div>
      <Skeleton className="h-40 w-full rounded-[10px]" />
    </div>
  );
}
