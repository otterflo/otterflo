import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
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
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { Delete02Icon, HugeiconsIcon, PencilEdit02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { bridgeErrorMessage, DESKTOP_EVENT } from "@/features/desktop/bridge";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { desktopLocalServers, localServerKeys, localServersStale, type LocalServer, type LocalServersView } from "./local-bridge";
import { LocalServerForm, useLocalServers } from "./local-form";
import { commandLine } from "./local-model";

/*
 * "On this computer" among the apps: the person's own MCP servers that the desktop app starts for agents on
 * this computer (src/local_servers in the app). Outside the desktop app nothing shows. Each has its switch
 * (off: no agent here sees it), Edit and Remove, and Add opens the form in place.
 */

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

/** The desktop app's "On this computer". Renders nothing anywhere else. */
export function LocalServersGroup({ className }: { className?: string }) {
  if (!desktopLocalServers()) return null;
  return <DesktopGroup className={className} />;
}

function DesktopGroup({ className }: { className?: string }) {
  const { workspace, me } = useActiveWorkspace();
  useStaleOnAppChange();
  const view = useLocalServers(workspace.id, me.user.id);
  const [editing, setEditing] = useState<string | "new" | null>(null);

  return (
    <section aria-label="On this computer" className={className}>
      <SectionTitle
        action={
          editing === "new" ? null : (
            <Button size="sm" variant="outline" aria-label="Add a server on this computer" onClick={() => setEditing("new")}>
              Add
            </Button>
          )
        }
      >
        On this computer
      </SectionTitle>
      {view.isError ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 pt-1 text-sm text-muted-foreground">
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

const FORM = "my-2 rounded-xl border border-line-raised bg-card p-4";

/** What the group shows once the app answered. */
export function GroupBody({ view, workspaceName, editing, onEdit }: { view: LocalServersView; workspaceName: string; editing: string | null; onEdit: (id: string | null) => void }) {
  return (
    <>
      {!view.allowed ? (
        <p role="status" className="pt-1 text-sm text-muted-foreground">
          {workspaceName} doesn’t allow MCP servers on people’s computers: agents here don’t see these.
        </p>
      ) : !view.onThisComputer && view.servers.length > 0 ? (
        <p className="pt-1 text-sm text-muted-foreground">{workspaceName} isn’t on this computer as a folder or drive yet. Agents here see these once it is.</p>
      ) : null}
      {editing === "new" ? <LocalServerForm className={FORM} onSaved={() => onEdit(null)} onCancel={() => onEdit(null)} /> : null}
      {view.servers.length === 0 && editing !== "new" ? (
        <p className="pt-1 text-sm text-muted-foreground">Add an MCP server that runs on this computer, such as one started with npx. Only agents here see it.</p>
      ) : (
        <ul className="flex min-w-0 flex-col pt-1">
          {view.servers.map((server) =>
            editing === server.id ? (
              <li key={server.id}>
                <LocalServerForm server={server} className={FORM} onSaved={() => onEdit(null)} onCancel={() => onEdit(null)} />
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
    <li className="flex h-[54px] min-w-0 items-center gap-3">
      <ColorIcon name="computer" size={28} className={cn("shrink-0", (dimmed || !enabled) && "opacity-60")} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span title={server.name} className="truncate text-sm font-medium text-foreground">
          {server.name}
        </span>
        <span title={line} className="truncate font-mono text-xs text-muted-foreground">
          {line}
        </span>
      </span>
      <Switch size="sm" checked={enabled} aria-label={enabled ? `${server.name} is on: agents here see it` : `${server.name} is off`} onCheckedChange={(next) => toggle.mutate(next)} />
      <DropdownMenu>
        <DropdownMenuTrigger render={<RowButton label={`More for ${server.name}`} />} />
        <DropdownMenuContent align="end" className="w-40">
          <DropdownMenuItem onClick={onEdit}>
            <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.5} />
            Edit
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={() => setConfirming(true)}>
            <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
            Remove
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {server.name}?</AlertDialogTitle>
            <AlertDialogDescription>Agents on this computer stop seeing its tools. Its command and variables are forgotten here.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction variant="destructive" loading={remove.isPending} onClick={() => remove.mutate(undefined, { onSettled: () => setConfirming(false) })}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}
