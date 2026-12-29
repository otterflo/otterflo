import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { AgentAvatar } from "@otterflo/ui/components/agent-avatar";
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
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@otterflo/ui/components/table";
import { Add01Icon, Copy01Icon, Delete02Icon, HugeiconsIcon, Key01Icon } from "@otterflo/ui/lib/icons";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { env } from "@/env";
import { ConnectAgentBox } from "@/features/agent-connections/connect-agent-box";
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
import { keyPreview } from "./connect-commands";
import { lastSeenLabel } from "./format";
import { canManageWorkspace } from "./permissions";
import { EmptyBox, LoadError, NarrowLine, PersonAvatar, RowMenuButton, SettingsPage, SettingsSection, SettingsTable, SkeletonRows } from "./settings-page";

function copy(text: string, what: string) {
  void navigator.clipboard
    .writeText(text)
    .then(() => toast.success(`${what} copied`))
    .catch(() => toast.error(`Couldn't copy the ${what.toLowerCase()}`));
}

/**
 * W11, API keys and agents: connecting an agent, which signs in with the person's own account
 * (contracts/agents-anywhere.md, "Signing agents in"), the agents connected, and the keys, for
 * scripts. A new key is shown once. Owners and admins see and revoke everyone's keys; members,
 * their own.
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
        <Button size="page" shortcut="mod+enter" onClick={() => setCreating(true)}>
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" />
          Create key
        </Button>
      }
    >
      <SettingsSection title="Connect an agent" aside="It signs in with your account: no key needed">
        <ConnectAgentBox apiUrl={env.apiUrl} workspaceId={workspace.id} workspaceSlug={workspace.slug} />
      </SettingsSection>

      <ConnectedAgentsSection />

      <SettingsSection title="Keys" count={keys.data?.length} aside="For scripts and CI: send one as Authorization: Bearer ofk_…">
        {keys.isPending ? (
          <SkeletonRows rows={3} height="h-11" />
        ) : keys.isError ? (
          <LoadError error={keys.error} onRetry={() => void keys.refetch()} />
        ) : keys.data.length === 0 ? (
          <EmptyBox>No keys yet.</EmptyBox>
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
    <SettingsTable>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="w-[28%] @max-[760px]/page:w-auto">Name</TableHead>
          <TableHead className="w-37 @max-[760px]/page:hidden">Key</TableHead>
          {showUsedBy ? <TableHead className="@max-[760px]/page:hidden">Used by</TableHead> : null}
          <TableHead className="@max-[760px]/page:hidden">Created by</TableHead>
          <TableHead className="w-27 @max-[620px]/page:hidden">Last used</TableHead>
          <TableHead className="w-13">
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {keys.map((key) => {
          const creator = key.createdBy ?? { userId: me.id, name: me.name || me.email };
          const usedBy = key.lastUsedBy?.name ?? (key.lastUsedAt ? "Other client" : "Not used yet");
          const lastUsed = lastSeenLabel(key.lastUsedAt);
          return (
            <TableRow key={key.id} className="hover:bg-transparent">
              <TableCell className="h-11 py-1" onPointerEnter={showCutText}>
                <span className="flex min-w-0 flex-col">
                  <span {...CUT} className="truncate font-medium">
                    {key.name}
                  </span>
                  <NarrowLine under={760}>
                    {keyPreview(key.start)} · {creator.name}
                    {showUsedBy ? ` · ${usedBy}` : null}
                    {key.lastUsedAt ? <span className="hidden @max-[620px]/page:inline"> · {lastUsed}</span> : null}
                  </NarrowLine>
                </span>
              </TableCell>
              <TableCell className="h-11 truncate @max-[760px]/page:hidden">{keyPreview(key.start)}</TableCell>
              {showUsedBy ? (
                <TableCell className="h-11 @max-[760px]/page:hidden" onPointerEnter={showCutText}>
                  {key.lastUsedBy ? (
                    <span className="flex min-w-0 items-center gap-2">
                      <AgentAvatar agent={key.lastUsedBy} />
                      <span {...CUT} className="truncate">
                        {usedBy}
                      </span>
                    </span>
                  ) : (
                    <span className="text-muted-foreground">{usedBy}</span>
                  )}
                </TableCell>
              ) : null}
              <TableCell className="h-11 @max-[760px]/page:hidden" onPointerEnter={showCutText}>
                <span className="flex min-w-0 items-center gap-2">
                  <PersonAvatar name={creator.name} size={20} />
                  <span {...CUT} className="truncate">
                    {creator.name}
                  </span>
                </span>
              </TableCell>
              <TableCell className="h-11 text-xs text-muted-foreground @max-[620px]/page:hidden">{lastUsed}</TableCell>
              <TableCell className="h-11 text-right">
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
    </SettingsTable>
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
    // The key is there once: a click beside the window doesn't take it away.
    <Dialog open={open} disablePointerDismissal={created !== null} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogContent className="sm:max-w-[480px]">
        {created ? (
          <>
            <DialogHeader>
              <DialogTitle>Copy your key</DialogTitle>
              <DialogDescription>Shown once. Scripts send it as Authorization: Bearer, to the API or to this workspace's MCP address.</DialogDescription>
            </DialogHeader>
            <div className="flex items-start gap-2 rounded-lg border border-line-raised bg-muted py-2 pr-2 pl-3.5">
              <code className="min-w-0 flex-1 py-0.5 text-xs leading-[18px] break-all text-foreground">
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
