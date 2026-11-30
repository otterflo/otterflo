import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  Add01Icon,
  ArrowRight01Icon,
  FileRemoveIcon,
  Folder01Icon,
  HugeiconsIcon,
  SecurityCheckIcon,
  Shield01Icon,
  VaultIcon,
  ViewOffSlashIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import type { WorkspaceSummary } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useNow } from "@/features/chats/use-now";
import { canManageWorkspace } from "@/features/settings/permissions";
import { EmptyBox, LoadError, SettingsPage, SkeletonRows } from "@/features/settings/settings-page";
import { secretsQuery } from "./api";
import { lastUsedLabel, savedLine } from "./format";
import { ScopeChip, SecretTile, UseChips, type ScopeTeam } from "./secret-bits";
import { SecretDialog, type SecretDialogState } from "./secret-dialog";
import { SecretPanel } from "./secret-panel";
import type { Secret } from "./types";

const FACTS: ReadonlyArray<{ icon: IconSvgElement; text: string }> = [
  { icon: FileRemoveIcon, text: "Never in files, chats or logs" },
  { icon: ViewOffSlashIcon, text: "Hidden for good once saved" },
  { icon: Folder01Icon, text: "Works in one folder, repo or everywhere" },
  { icon: SecurityCheckIcon, text: "Only the runs you pick" },
];

/**
 * Settings › Secrets (W117a–c): keys and passwords that runs get as environment variables when
 * they start (contracts/secrets.md). Everyone sees the names and where they work; owners and
 * admins add, replace, change and delete them. Values never come back.
 */
export function SecretsPage() {
  const { workspace } = useActiveWorkspace();
  const manage = canManageWorkspace(workspace.role);
  const secrets = useQuery(secretsQuery(workspace.id));
  const teams = useQuery(teamsQuery(workspace.id));
  const search: { secret?: string } = useSearch({ strict: false });
  const navigate = useNavigate();
  const now = new Date(useNow(30_000));
  const [dialog, setDialog] = useState<SecretDialogState | null>(null);
  // The secret saved a moment ago, for W117c's "Saved".
  const [savedId, setSavedId] = useState<string | null>(null);

  const list = secrets.data ?? [];
  const open = list.find((secret) => secret.id === search.secret) ?? null;
  const show = (secretId: string | null) =>
    void navigate({ ...at.settings("secrets"), search: secretId ? { secret: secretId } : {}, replace: true });
  const saved = (secret: Secret) => {
    setSavedId(secret.id);
    show(secret.id);
  };
  const add = () => setDialog({ mode: "create" });

  return (
    <SettingsPage
      title="Secrets"
      description="Keys and passwords that runs can use, kept out of every file."
      action={
        manage && list.length > 0 ? (
          <Button onClick={add}>
            <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
            Add secret
          </Button>
        ) : undefined
      }
    >
      {secrets.isPending ? (
        <SkeletonRows rows={4} height="h-[61px]" />
      ) : secrets.isError ? (
        <LoadError error={secrets.error} onRetry={() => void secrets.refetch()} />
      ) : list.length === 0 ? (
        <EmptyBox
          icon={VaultIcon}
          action={
            manage ? (
              <Button onClick={add}>
                <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
                Add secret
              </Button>
            ) : null
          }
        >
          {manage ? "No secrets yet. Add a key or password for runs to use." : "No secrets yet. Owners and admins add them."}
        </EmptyBox>
      ) : (
        <SecretsList
          secrets={list}
          workspace={workspace}
          teams={teams.data ?? []}
          openId={open?.id ?? null}
          now={now}
        />
      )}
      {open ? (
        <SecretPanel
          key={open.id}
          secret={open}
          workspaceId={workspace.id}
          manage={manage}
          justSaved={savedId === open.id}
          onClose={() => {
            setSavedId(null);
            show(null);
          }}
          onChange={(focus) => setDialog({ mode: "edit", secret: open, focus })}
          onSaved={saved}
          onDeleted={() => {
            setSavedId(null);
            show(null);
          }}
        />
      ) : null}
      {manage ? <SecretDialog state={dialog} workspace={workspace} onClose={() => setDialog(null)} onSaved={saved} /> : null}
    </SettingsPage>
  );
}

const teamIdOf = (secret: Secret): string | null => (secret.scope.kind === "workspace" ? null : secret.scope.teamId);

/** The strip of promises, the table and its footer (W117a). */
export function SecretsList({
  secrets,
  workspace,
  teams,
  openId,
  now,
}: {
  secrets: readonly Secret[];
  workspace: Pick<WorkspaceSummary, "name" | "logo" | "color">;
  teams: readonly ScopeTeam[];
  openId: string | null;
  now: Date;
}) {
  return (
    <div className="-mt-3 flex flex-col gap-5">
      <ul aria-label="How secrets work" className="flex flex-wrap items-center gap-x-[18px] gap-y-1 rounded-lg border border-border bg-sidebar px-3.5 py-2.5">
        {FACTS.map((fact) => (
          <li key={fact.text} className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <HugeiconsIcon icon={fact.icon} strokeWidth={1.75} aria-hidden className="size-[15px] shrink-0" />
            {fact.text}
          </li>
        ))}
      </ul>
      <div role="table" aria-label="Secrets" className="flex flex-col rounded-lg border border-border">
        <div role="row" className="flex h-8 shrink-0 items-center gap-4 rounded-t-lg border-b border-border bg-sidebar px-4 text-xs font-medium text-muted-foreground">
          <span role="columnheader" className="min-w-0 flex-1">
            Secret
          </span>
          <span role="columnheader" className="w-[200px] shrink-0">
            Works in
          </span>
          <span role="columnheader" className="w-[190px] shrink-0">
            Runs that may use it
          </span>
          <span role="columnheader" className="w-24 shrink-0">
            Last used
          </span>
          <span role="columnheader" className="w-4 shrink-0">
            <span className="sr-only">Open</span>
          </span>
        </div>
        {secrets.map((secret) => (
          <SecretRow
            key={secret.id}
            secret={secret}
            workspace={workspace}
            team={teams.find((team) => team.id === teamIdOf(secret)) ?? null}
            open={secret.id === openId}
            now={now}
          />
        ))}
      </div>
      <div className="flex items-center justify-between gap-4 text-xs text-muted-foreground">
        <span className="flex min-w-0 items-center gap-1.5">
          <HugeiconsIcon icon={Shield01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
          Only owners and admins add and change secrets. Runs get them when they start, never as text.
        </span>
        <span className="shrink-0 tabular-nums">{secrets.length === 1 ? "1 secret" : `${secrets.length} secrets`}</span>
      </div>
    </div>
  );
}

/** One secret (W117a): its tile, name and who saved it, where it works, which runs, last used. */
export function SecretRow({
  secret,
  workspace,
  team,
  open,
  now,
}: {
  secret: Secret;
  workspace: Pick<WorkspaceSummary, "name" | "logo" | "color">;
  team: ScopeTeam | null;
  open: boolean;
  now: Date;
}) {
  return (
    <Link
      {...at.settings("secrets")}
      search={{ secret: secret.id }}
      replace
      role="row"
      aria-current={open ? "true" : undefined}
      className={cn(
        "flex items-center gap-4 border-b border-border px-4 py-3 transition-colors outline-none last:rounded-b-lg last:border-b-0 hover:bg-accent/50 focus-visible:bg-accent",
        open && "bg-tint hover:bg-tint focus-visible:bg-tint-hover",
      )}
    >
      <span role="cell" className="flex min-w-0 flex-1 items-center gap-3">
        <SecretTile name={secret.name} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate font-mono text-sm font-medium text-foreground">{secret.name}</span>
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span aria-label="Value hidden" className="shrink-0 tracking-[0.1em]">
              ••••••••
            </span>
            <span className="truncate">{savedLine(secret, now)}</span>
          </span>
        </span>
      </span>
      <span role="cell" className="flex w-[200px] shrink-0">
        <ScopeChip scope={secret.scope} workspace={workspace} team={team} />
      </span>
      <span role="cell" className="flex w-[190px] shrink-0">
        <UseChips secret={secret} />
      </span>
      <span role="cell" className={cn("w-24 shrink-0 text-xs", secret.lastUsedAt ? "text-foreground" : "text-muted-foreground")}>
        {lastUsedLabel(secret.lastUsedAt, now)}
      </span>
      <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  );
}
