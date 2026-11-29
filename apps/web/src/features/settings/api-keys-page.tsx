import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { AgentTile } from "@otterflo/ui/components/agent-tile";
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
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@otterflo/ui/components/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Field, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { toast } from "@otterflo/ui/components/sonner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@otterflo/ui/components/table";
import { Add01Icon, Copy01Icon, Delete02Icon, HugeiconsIcon, Key01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { env } from "@/env";
import { ConnectedAgentsSection } from "@/features/agent-connections/connected-agents-section";
import type { User } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import {
  apiKeysQuery,
  refreshRoleOnForbidden,
  useCreateApiKey,
  useRevokeApiKey,
  type ApiKeyScope,
  type CreatedApiKey,
  type SettingsApiKey,
} from "./api";
import { connectCommands, keyPreview, type ConnectCommand } from "./connect-commands";
import { lastSeenLabel } from "./format";
import { canManageWorkspace } from "./permissions";
import { EmptyBox, LoadError, PersonAvatar, RowMenuButton, SettingsPage, SettingsSection, SkeletonRows } from "./settings-page";

function copy(text: string, what: string) {
  void navigator.clipboard
    .writeText(text)
    .then(() => toast.success(`${what} copied`))
    .catch(() => toast.error(`Couldn't copy the ${what.toLowerCase()}`));
}

/**
 * W11, API keys and agents: the commands that connect Claude Code and Codex to the workspace,
 * and the keys they use. A new key is shown once; while the page stays open, the commands carry
 * it, ready to paste. Owners and admins see and revoke everyone's keys; members, their own.
 */
export function ApiKeysPage() {
  const { me, workspace } = useActiveWorkspace();
  const scope: ApiKeyScope = canManageWorkspace(workspace.role) ? "all" : "mine";
  const keys = useQuery(apiKeysQuery(workspace.id, scope));
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);

  // Everyone's keys are for owners and admins: a 403 means this person's role just changed.
  useEffect(() => refreshRoleOnForbidden(queryClient, keys.error), [queryClient, keys.error]);
  const [fresh, setFresh] = useState<CreatedApiKey | null>(null);
  const [revoking, setRevoking] = useState<SettingsApiKey | null>(null);

  return (
    <SettingsPage
      title="API keys and agents"
      action={
        <Button shortcut="mod+enter" onClick={() => setCreating(true)}>
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
          Create key
        </Button>
      }
    >
      <SettingsSection title="Connect an agent" aside={fresh ? `With ${fresh.name}` : undefined}>
        <ConnectAgents commands={connectCommands(env.apiUrl, fresh?.key)} />
      </SettingsSection>

      <ConnectedAgentsSection />

      <SettingsSection title="Keys" count={keys.data?.length}>
        {keys.isPending ? (
          <SkeletonRows rows={3} height="h-9" />
        ) : keys.isError ? (
          <LoadError error={keys.error} onRetry={() => void keys.refetch()} />
        ) : keys.data.length === 0 ? (
          <EmptyBox icon={Key01Icon}>No keys yet.</EmptyBox>
        ) : (
          <KeysTable keys={keys.data} me={me.user} onRevoke={setRevoking} />
        )}
      </SettingsSection>

      <CreateKeyDialog
        open={creating}
        onOpenChange={setCreating}
        workspaceId={workspace.id}
        workspaceName={workspace.name}
        onCreated={setFresh}
      />
      <RevokeKeyDialog
        apiKey={revoking}
        me={me.user}
        workspaceId={workspace.id}
        onClose={() => setRevoking(null)}
        onRevoked={(key) => {
          if (key.id === fresh?.id) setFresh(null);
        }}
      />
    </SettingsPage>
  );
}

function ConnectAgents({ commands }: { commands: ConnectCommand[] }) {
  return (
    <div className="flex flex-col rounded-xl border border-border">
      {commands.map((item, index) => (
        <div key={item.agent} className={cn("flex flex-col gap-2.5 p-3.5", index > 0 && "border-t border-border")}>
          <div className="flex items-center gap-3">
            <AgentTile size="lg" className="size-7 rounded-[7px] [&_svg]:size-4" />
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.name}</span>
            <Button variant="outline" size="sm" onClick={() => copy(item.command, "Command")}>
              <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3" />
              Copy
              <span className="sr-only"> the {item.name} command</span>
            </Button>
          </div>
          <pre className="rounded-md border border-border bg-muted px-3 py-2.5 font-mono text-xs leading-[18px] whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">
            {item.command}
          </pre>
        </div>
      ))}
    </div>
  );
}

function KeysTable({
  keys,
  me,
  onRevoke,
}: {
  keys: SettingsApiKey[];
  me: User;
  onRevoke: (key: SettingsApiKey) => void;
}) {
  // "Used by" needs the API's lastUsedBy; until it sends one, the column stays out.
  const showUsedBy = keys.some((key) => key.lastUsedBy !== undefined);
  return (
    <Table className="table-fixed">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="w-[232px] pl-2 font-normal">Name</TableHead>
          <TableHead className="w-[148px] px-0 font-normal">Key</TableHead>
          {showUsedBy ? <TableHead className="w-[164px] px-0 font-normal">Used by</TableHead> : null}
          <TableHead className="px-0 font-normal">Created by</TableHead>
          <TableHead className="w-28 px-0 font-normal">Last used</TableHead>
          <TableHead className="w-10 px-0">
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {keys.map((key) => {
          const creator = key.createdBy ?? { userId: me.id, name: me.name || me.email };
          return (
            <TableRow key={key.id} className="hover:bg-transparent">
              <TableCell className="truncate pr-3 pl-2 font-medium">{key.name}</TableCell>
              <TableCell className="truncate px-0 pr-3 font-mono">{keyPreview(key.start)}</TableCell>
              {showUsedBy ? (
                <TableCell className="px-0 pr-3">
                  {key.lastUsedBy ? (
                    <span className="flex min-w-0 items-center gap-2">
                      <AgentTile size="sm" />
                      <span className="truncate">{key.lastUsedBy.name}</span>
                    </span>
                  ) : (
                    <span className="text-muted-foreground">{key.lastUsedAt ? "Other client" : "Not used yet"}</span>
                  )}
                </TableCell>
              ) : null}
              <TableCell className="px-0 pr-3">
                <span className="flex min-w-0 items-center gap-2">
                  <PersonAvatar name={creator.name} size={20} />
                  <span className="truncate">{creator.name}</span>
                </span>
              </TableCell>
              <TableCell className="px-0 text-xs text-muted-foreground">{lastSeenLabel(key.lastUsedAt)}</TableCell>
              <TableCell className="px-0 text-center">
                <DropdownMenu>
                  <DropdownMenuTrigger render={<RowMenuButton label={`More for ${key.name}`} />} />
                  <DropdownMenuContent align="end" className="w-44">
                    <DropdownMenuItem variant="destructive" onClick={() => onRevoke(key)}>
                      <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
                      Revoke key
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

/** Name a key, then copy it: the dialog shows the whole key once. */
function CreateKeyDialog({
  open,
  onOpenChange,
  workspaceId,
  workspaceName,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  workspaceName: string;
  onCreated: (key: CreatedApiKey) => void;
}) {
  const create = useCreateApiKey(workspaceId);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedApiKey | null>(null);

  function close() {
    onOpenChange(false);
    setName("");
    setError(null);
    setCreated(null);
  }

  async function submit() {
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Name the key, so you can tell it apart later.");
      return;
    }
    setError(null);
    try {
      const key = await create.mutateAsync(trimmed);
      setCreated(key);
      onCreated(key);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Couldn't create the key. Try again.");
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogContent className="sm:max-w-[480px]">
        {created ? (
          <>
            <DialogHeader>
              <DialogTitle>Copy your key</DialogTitle>
              <DialogDescription>Shown once. The commands on this page use it until you leave.</DialogDescription>
            </DialogHeader>
            <div className="flex items-start gap-2 rounded-md border border-border bg-muted py-2 pr-2 pl-3">
              <code className="min-w-0 flex-1 py-0.5 font-mono text-xs leading-[18px] break-all text-foreground">
                {created.key}
              </code>
              <Button variant="outline" size="sm" onClick={() => copy(created.key, "Key")}>
                <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3" />
                Copy
              </Button>
            </div>
            <DialogFooter>
              <Button shortcut="mod+enter" onClick={close}>
                Done
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Create key</DialogTitle>
              <DialogDescription>It acts as you in {workspaceName}, for agents and scripts.</DialogDescription>
            </DialogHeader>
            <form
              id="create-key"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
            >
              <Field>
                <FieldLabel htmlFor="key-name">Name</FieldLabel>
                <Input
                  id="key-name"
                  autoFocus
                  autoComplete="off"
                  maxLength={64}
                  placeholder="Claude Code on my laptop"
                  value={name}
                  aria-invalid={error ? true : undefined}
                  onChange={(event) => {
                    setName(event.target.value);
                    if (error) setError(null);
                  }}
                />
                <FieldError>{error}</FieldError>
              </Field>
            </form>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
              <Button type="submit" form="create-key" shortcut="mod+enter" loading={create.isPending}>
                Create key
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function RevokeKeyDialog({
  apiKey,
  me,
  workspaceId,
  onClose,
  onRevoked,
}: {
  apiKey: SettingsApiKey | null;
  me: User;
  workspaceId: string;
  onClose: () => void;
  onRevoked: (key: SettingsApiKey) => void;
}) {
  const revoke = useRevokeApiKey(workspaceId);
  const shown = useRef<SettingsApiKey | null>(null);
  if (apiKey) shown.current = apiKey;
  const current = apiKey ?? shown.current;
  const owner = current?.createdBy && current.createdBy.userId !== me.id ? current.createdBy.name : null;

  return (
    <AlertDialog open={apiKey !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className="text-destructive">
            <HugeiconsIcon icon={Key01Icon} strokeWidth={1.5} />
          </AlertDialogMedia>
          <AlertDialogTitle>Revoke “{current?.name}”?</AlertDialogTitle>
          <AlertDialogDescription>
            {owner ? `It's ${owner}'s key. ` : null}Anything using it stops working at once.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            shortcut="mod+backspace"
            loading={revoke.isPending}
            onClick={() => {
              if (!apiKey) return;
              revoke.mutate(apiKey.id, {
                onSuccess: () => {
                  toast.success(`Revoked “${apiKey.name}”`);
                  onRevoked(apiKey);
                  onClose();
                },
                onError: (error) => toast.error("Couldn't revoke the key", { description: error.message }),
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
