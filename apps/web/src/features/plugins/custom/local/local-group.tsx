import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@otterflo/ui/components/sonner";
import { Button } from "@otterflo/ui/components/button";
import { Switch } from "@otterflo/ui/components/switch";
import { Add01Icon, Alert02Icon, ComputerIcon, Delete02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { bridgeErrorMessage, DESKTOP_EVENT } from "@/features/desktop/bridge";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { KindBadge } from "../../kind-badge";
import { desktopLocalServers, localServerKeys, localServersStale, type LocalServer, type LocalServersView } from "./local-bridge";
import { LocalServerForm, useLocalServers } from "./local-form";
import { commandLine } from "./local-model";

/*
 * "On this computer" on the Plugins page: the person's own MCP servers the desktop app starts for
 * agents on this computer (src/local_servers in the app). Only inside the desktop app; elsewhere
 * nothing shows. Each row has its switch (off: no agent here sees it), Edit and Remove; Add opens
 * the form in place.
 */

const sectionTitle = "text-md font-semibold tracking-[-0.015em] text-foreground";

/** Reads the list again when the app says agents, drives or accounts changed. */
function useStaleOnAppChange() {
  const queryClient = useQueryClient();
  useEffect(() => {
    const handler = (event: Event) => {
      if (localServersStale((event as CustomEvent).detail)) void queryClient.invalidateQueries({ queryKey: localServerKeys.all });
    };
    window.addEventListener(DESKTOP_EVENT, handler);
    return () => window.removeEventListener(DESKTOP_EVENT, handler);
  }, [queryClient]);
}

/** The Plugins page's "On this computer" group. Renders nothing outside the desktop app. */
export function LocalServersGroup({ className }: { className?: string }) {
  if (!desktopLocalServers()) return null;
  return <DesktopGroup className={className} />;
}

function DesktopGroup({ className }: { className?: string }) {
  const { workspace, me } = useActiveWorkspace();
  useStaleOnAppChange();
  const view = useLocalServers(workspace.id, me.user.id);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const servers = view.data?.servers ?? [];

  return (
    <section aria-label="On this computer" className={cn("flex min-w-0 flex-col gap-3", className)}>
      <div className="flex items-center gap-3">
        <h2 className={sectionTitle}>On this computer</h2>
        <span className="text-xs text-muted-foreground tabular-nums">{view.isPending ? "" : servers.length}</span>
        <span className="flex-1" />
        {editing !== "new" ? (
          <Button variant="outline" onClick={() => setEditing("new")}>
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" aria-hidden />
            Add a server
          </Button>
        ) : null}
      </div>
      {view.isError ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          The servers on this computer couldn’t be read.
          <Button size="sm" variant="outline" onClick={() => void view.refetch()}>
            Try again
          </Button>
        </div>
      ) : view.data ? (
        <GroupBody view={view.data} workspaceName={workspace.name} editing={editing} onEdit={setEditing} />
      ) : null}
    </section>
  );
}

/** What the group shows once the app answered. */
export function GroupBody({ view, workspaceName, editing, onEdit }: { view: LocalServersView; workspaceName: string; editing: string | null; onEdit: (id: string | null) => void }) {
  return (
    <>
      {!view.allowed ? (
        <p role="status" className="flex items-center gap-2 text-xs text-warning">
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
          {workspaceName} doesn’t allow MCP servers on people’s computers: agents here don’t see these.
        </p>
      ) : !view.onThisComputer && view.servers.length > 0 ? (
        <p className="text-xs text-muted-foreground">{workspaceName} isn’t on this computer as a folder or drive yet. Agents here see these once it is.</p>
      ) : null}
      {editing === "new" ? <LocalServerForm className="rounded-lg border border-border p-4" onSaved={() => onEdit(null)} onCancel={() => onEdit(null)} /> : null}
      {view.servers.length === 0 && editing !== "new" ? (
        <p className="text-sm text-muted-foreground">Add an MCP server that runs on this computer, such as one started with npx. Only agents here see it.</p>
      ) : (
        <ul className="flex min-w-0 flex-col divide-y divide-border">
          {view.servers.map((server) =>
            editing === server.id ? (
              <li key={server.id} className="py-4">
                <LocalServerForm server={server} className="rounded-lg border border-border p-4" onSaved={() => onEdit(null)} onCancel={() => onEdit(null)} />
              </li>
            ) : (
              <LocalServerRow key={server.id} server={server} dimmed={!view.allowed} onEdit={() => onEdit(server.id)} />
            ),
          )}
        </ul>
      )}
    </>
  );
}

export function LocalServerRow({ server, dimmed = false, onEdit }: { server: LocalServer; dimmed?: boolean; onEdit: () => void }) {
  const { workspace, me } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const options = { userId: me.user.id };
  const done = () => void queryClient.invalidateQueries({ queryKey: localServerKeys.all });
  const failed = (what: string) => (error: unknown) => toast.error(what, { description: bridgeErrorMessage(error) });
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => desktopLocalServers()!.setLocalServerEnabled(workspace.id, server.id, enabled, options),
    onSuccess: done,
    onError: failed(`${server.name} couldn’t be changed`),
  });
  const remove = useMutation({
    mutationFn: () => desktopLocalServers()!.removeLocalServer(workspace.id, server.id, options),
    onSuccess: done,
    onError: failed(`${server.name} couldn’t be removed`),
  });
  const enabled = toggle.isPending && toggle.variables !== undefined ? toggle.variables : server.enabled;
  const line = commandLine(server);

  return (
    <li className="flex min-w-0 items-center gap-3 py-4">
      <span aria-hidden className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground", (dimmed || !enabled) && "opacity-60")}>
        <HugeiconsIcon icon={ComputerIcon} strokeWidth={1.75} className="size-4.5" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <span title={server.name} className="truncate text-sm font-medium text-foreground">
            {server.name}
          </span>
          <KindBadge kind="custom" />
        </span>
        <span title={line} className="truncate font-mono text-xs text-muted-foreground">
          {line}
        </span>
      </span>
      {confirming ? (
        <span className="flex shrink-0 items-center gap-2">
          <span className="text-xs text-muted-foreground">Remove {server.name}?</span>
          <Button size="sm" variant="outline" onClick={() => setConfirming(false)}>
            Keep
          </Button>
          <Button size="sm" variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>
            Remove
          </Button>
        </span>
      ) : (
        <span className="flex shrink-0 items-center gap-1">
          <Button size="sm" variant="ghost" onClick={onEdit}>
            Edit
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label={`Remove ${server.name}`} className="text-muted-foreground" onClick={() => setConfirming(true)}>
            <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.75} aria-hidden />
          </Button>
          <Switch className="ml-2" checked={enabled} aria-label={enabled ? `${server.name} is on: agents here see it` : `${server.name} is off`} onCheckedChange={(next) => toggle.mutate(next)} />
        </span>
      )}
    </li>
  );
}
