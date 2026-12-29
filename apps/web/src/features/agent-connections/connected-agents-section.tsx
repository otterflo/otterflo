import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Field, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { toast } from "@otterflo/ui/components/sonner";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@otterflo/ui/components/table";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { Delete02Icon, HugeiconsIcon, PencilEdit02Icon, PlugSocketIcon } from "@otterflo/ui/lib/icons";
import { RUN_MODES } from "@/features/settings/agent-rules";
import { agentSettingsQuery, refreshRoleOnForbidden } from "@/features/settings/api";
import { lastSeenLabel } from "@/features/settings/format";
import { canManageWorkspace } from "@/features/settings/permissions";
import { EmptyBox, LoadError, NarrowLine, PersonAvatar, RowMenuButton, SettingsSection, SettingsTable, SkeletonRows } from "@/features/settings/settings-page";
import { AgentLogo } from "@/lib/agents/agent-logo";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { agentConnectionsQuery, useRevokeAgentConnection, useUpdateAgentConnection } from "./api";
import { aboveCap, cleanDevice, connectedLabel, connectionName, setUpLine } from "./labels";
import type { AgentConnection, ConnectionMode } from "./types";

const MODE_LABEL = Object.fromEntries(RUN_MODES.map((mode) => [mode.value, mode.label])) as Record<ConnectionMode, string>;

/**
 * Connected agents (contracts/agents-anywhere.md, "Connected agents"), above Keys on Settings ›
 * API keys and agents: the agents signed in to the MCP server as someone, in the keys' table
 * pattern. Its person renames a connection's device, changes its mode (up to the workspace's
 * highest) and revokes it; owners and admins see everyone's and revoke any.
 */
export function ConnectedAgentsSection() {
  const { me, workspace } = useActiveWorkspace();
  const scope = canManageWorkspace(workspace.role) ? "all" : "mine";
  const connections = useQuery(agentConnectionsQuery(workspace.id, scope));
  const settings = useQuery(agentSettingsQuery(workspace.id));
  const queryClient = useQueryClient();
  const [renaming, setRenaming] = useState<AgentConnection | null>(null);
  const [revoking, setRevoking] = useState<AgentConnection | null>(null);

  // Everyone's connections are for owners and admins: a 403 means this person's role just changed.
  useEffect(() => refreshRoleOnForbidden(queryClient, connections.error), [queryClient, connections.error]);

  return (
    <SettingsSection title="Connected agents" count={connections.data?.length}>
      {connections.isPending ? (
        <SkeletonRows rows={2} height="h-13" />
      ) : connections.isError ? (
        <LoadError error={connections.error} onRetry={() => void connections.refetch()} />
      ) : connections.data.length === 0 ? (
        <EmptyBox>No agents signed in yet. Connect one above, and it shows here.</EmptyBox>
      ) : (
        <ConnectionsTable
          connections={connections.data}
          myId={me.user.id}
          showPerson={scope === "all"}
          workspaceId={workspace.id}
          maxMode={settings.data?.maxRunMode ?? null}
          workspaceName={workspace.name}
          onRename={setRenaming}
          onRevoke={setRevoking}
        />
      )}
      <RenameDialog connection={renaming} workspaceId={workspace.id} onClose={() => setRenaming(null)} />
      <RevokeDialog connection={revoking} myId={me.user.id} workspaceId={workspace.id} workspaceName={workspace.name} onClose={() => setRevoking(null)} />
    </SettingsSection>
  );
}

function ConnectionsTable({
  connections,
  myId,
  showPerson,
  workspaceId,
  workspaceName,
  maxMode,
  onRename,
  onRevoke,
}: {
  connections: AgentConnection[];
  myId: string;
  showPerson: boolean;
  workspaceId: string;
  workspaceName: string;
  maxMode: ConnectionMode | null;
  onRename: (connection: AgentConnection) => void;
  onRevoke: (connection: AgentConnection) => void;
}) {
  return (
    <SettingsTable>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>Agent</TableHead>
          {showPerson ? <TableHead className="w-41 @max-[760px]/page:hidden">Person</TableHead> : null}
          <TableHead className="w-44 @max-[620px]/page:w-36">Mode</TableHead>
          <TableHead className="w-27 @max-[620px]/page:hidden">Last used</TableHead>
          <TableHead className="w-13">
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {connections.map((connection) => {
          const name = connectionName(connection.agent.name, connection.device);
          const mine = connection.person.userId === myId;
          const person = mine ? "You" : connection.person.name;
          const lastUsed = lastSeenLabel(connection.lastUsedAt);
          return (
            <TableRow key={connection.id} className="hover:bg-transparent">
              <TableCell className="h-13 py-1.5" onPointerEnter={showCutText}>
                <span className="flex min-w-0 items-center gap-3">
                  <AgentLogo agent={connection.agent} size={20} />
                  <span className="flex min-w-0 flex-col">
                    <span {...CUT} className="truncate font-medium">
                      {name}
                    </span>
                    <span {...CUT} className="truncate text-xs text-muted-foreground">
                      {setUpLine(connection.client.kind, connection.client.host)} · {connectedLabel(connection.createdAt)}
                    </span>
                    {/* Whose goes under 760, and when under 620. */}
                    <NarrowLine under={showPerson ? 760 : 620}>
                      {showPerson ? person : null}
                      <span className="hidden @max-[620px]/page:inline">
                        {showPerson ? " · " : null}
                        {connection.lastUsedAt ? lastUsed : "Never used"}
                      </span>
                    </NarrowLine>
                  </span>
                </span>
              </TableCell>
              {showPerson ? (
                <TableCell className="@max-[760px]/page:hidden" onPointerEnter={showCutText}>
                  <span className="flex min-w-0 items-center gap-2">
                    <PersonAvatar name={connection.person.name} size={20} />
                    <span {...CUT} className="truncate">
                      {person}
                    </span>
                  </span>
                </TableCell>
              ) : null}
              <TableCell>
                {mine ? (
                  <ModePicker connection={connection} name={name} workspaceId={workspaceId} workspaceName={workspaceName} maxMode={maxMode} />
                ) : (
                  <span className="truncate text-muted-foreground">{MODE_LABEL[connection.mode]}</span>
                )}
              </TableCell>
              <TableCell className="text-xs text-muted-foreground @max-[620px]/page:hidden">{lastUsed}</TableCell>
              <TableCell className="text-right">
                <DropdownMenu>
                  <DropdownMenuTrigger render={<RowMenuButton label={`More for ${name}`} />} />
                  <DropdownMenuContent align="end" className="w-48">
                    {mine ? (
                      <>
                        <DropdownMenuItem onClick={() => onRename(connection)}>
                          <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.5} />
                          Rename computer
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                      </>
                    ) : null}
                    <DropdownMenuItem variant="destructive" onClick={() => onRevoke(connection)}>
                      <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
                      Revoke
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </SettingsTable>
  );
}

/** The connection's mode, at most the workspace's highest; the ones above it are shown, off. */
function ModePicker({
  connection,
  name,
  workspaceId,
  workspaceName,
  maxMode,
}: {
  connection: AgentConnection;
  name: string;
  workspaceId: string;
  workspaceName: string;
  maxMode: ConnectionMode | null;
}) {
  const update = useUpdateAgentConnection(workspaceId);
  return (
    <Select
      value={connection.mode}
      items={MODE_LABEL}
      disabled={update.isPending}
      onValueChange={(next) => {
        const mode = next as ConnectionMode | null;
        if (!mode || mode === connection.mode) return;
        update.mutate(
          { id: connection.id, mode },
          {
            onSuccess: () => toast.success(`${name}: ${MODE_LABEL[mode]}`),
            onError: (error) => toast.error("Couldn't change the mode", { description: error.message }),
          },
        );
      }}
    >
      <SelectTrigger size="sm" aria-label={`Mode for ${name}`} className="max-w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="w-auto min-w-(--anchor-width)">
        {RUN_MODES.map((mode) => {
          const off = aboveCap(mode.value, maxMode);
          return (
            <SelectItem key={mode.value} value={mode.value} disabled={off}>
              {mode.label}
              {off ? <span className="text-xs text-muted-foreground">Off in {workspaceName}</span> : null}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}

/** Rename the computer a connection is labeled with: "Claude Code on <it>". */
function RenameDialog({ connection, workspaceId, onClose }: { connection: AgentConnection | null; workspaceId: string; onClose: () => void }) {
  const update = useUpdateAgentConnection(workspaceId);
  const shown = useRef<AgentConnection | null>(null);
  if (connection) shown.current = connection;
  const current = connection ?? shown.current;
  const [device, setDevice] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Each time it opens, it starts from the connection's own name.
  useEffect(() => {
    if (!connection) return;
    setDevice(connection.device ?? "");
    setError(null);
  }, [connection]);

  function submit() {
    if (!connection) return;
    const cleaned = cleanDevice(device);
    if (!cleaned) {
      setError(device.trim() ? "Name this computer in 1 to 64 characters." : "Say which computer this is.");
      return;
    }
    update.mutate(
      { id: connection.id, device: cleaned },
      {
        onSuccess: (updated) => {
          toast.success(`Renamed to “${connectionName(updated.agent.name, updated.device)}”`);
          onClose();
        },
        onError: (problem) => setError(problem.message),
      },
    );
  }

  return (
    <Dialog open={connection !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>Rename computer</DialogTitle>
          <DialogDescription>Settings shows it as “{connectionName(current?.agent.name ?? "", device.trim() || null)}”.</DialogDescription>
        </DialogHeader>
        <form
          id="rename-connection"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Field>
            <FieldLabel htmlFor="connection-device">Computer</FieldLabel>
            <Input
              id="connection-device"
              autoFocus
              autoComplete="off"
              maxLength={64}
              value={device}
              aria-invalid={error ? true : undefined}
              onChange={(event) => {
                setDevice(event.target.value);
                if (error) setError(null);
              }}
            />
            <FieldError>{error}</FieldError>
          </Field>
        </form>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
          <Button type="submit" form="rename-connection" shortcut="mod+enter" loading={update.isPending}>
            Rename
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RevokeDialog({
  connection,
  myId,
  workspaceId,
  workspaceName,
  onClose,
}: {
  connection: AgentConnection | null;
  myId: string;
  workspaceId: string;
  workspaceName: string;
  onClose: () => void;
}) {
  const revoke = useRevokeAgentConnection(workspaceId);
  const shown = useRef<AgentConnection | null>(null);
  if (connection) shown.current = connection;
  const current = connection ?? shown.current;
  const name = current ? connectionName(current.agent.name, current.device) : "";
  const owner = current && current.person.userId !== myId ? current.person.name : null;

  return (
    <AlertDialog open={connection !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className="text-destructive">
            <HugeiconsIcon icon={PlugSocketIcon} strokeWidth={1.5} />
          </AlertDialogMedia>
          <AlertDialogTitle>Revoke “{name}”?</AlertDialogTitle>
          <AlertDialogDescription>
            {owner ? `It's ${owner}'s agent. ` : null}
            {name} stops working in {workspaceName} until it signs in again.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            shortcut="mod+backspace"
            loading={revoke.isPending}
            onClick={() => {
              if (!connection) return;
              revoke.mutate(connection.id, {
                onSuccess: () => {
                  toast.success(`Revoked “${name}”`);
                  onClose();
                },
                onError: (error) => toast.error("Couldn't revoke it", { description: error.message }),
              });
            }}
          >
            Revoke
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
