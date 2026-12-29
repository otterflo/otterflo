import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import {
  Add01Icon,
  ArrowRight01Icon,
  FileRemoveIcon,
  Folder01Icon,
  HugeiconsIcon,
  SecurityCheckIcon,
  Shield01Icon,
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
import { EmptyBox, LINK_TABLE, LoadError, NarrowLine, PageNote, SettingsCard, SettingsPage, SkeletonRows } from "@/features/settings/settings-page";
import { secretsQuery } from "./api";
import { lastUsedLabel, savedLine, scopeText, usesSummary } from "./format";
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
          <Button size="page" onClick={add}>
            <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" />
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

const WORKS_COLUMN = "min-w-0 flex-1 @max-[760px]/page:hidden";
const RUNS_COLUMN = "min-w-0 flex-1 @max-[760px]/page:hidden";
const USED_COLUMN = "w-24 shrink-0 @max-[620px]/page:hidden";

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
    <div className="flex flex-col gap-4">
      <ul aria-label="How secrets work" className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 rounded-xl bg-muted px-5 py-3">
        {FACTS.map((fact) => (
          <li key={fact.text} className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <HugeiconsIcon icon={fact.icon} strokeWidth={1.75} aria-hidden className="size-[15px] shrink-0" />
            {fact.text}
          </li>
        ))}
      </ul>
      <SettingsCard className="overflow-hidden">
        <div role="table" aria-label="Secrets">
          <div role="row" className={LINK_TABLE.head}>
            <span role="columnheader" className="min-w-0 flex-[1.5]">
              Secret
            </span>
            <span role="columnheader" className={WORKS_COLUMN}>
              Works in
            </span>
            <span role="columnheader" className={RUNS_COLUMN}>
              Runs that may use it
            </span>
            <span role="columnheader" className={USED_COLUMN}>
              Last used
            </span>
            <span aria-hidden className="w-4 shrink-0" />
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
      </SettingsCard>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <PageNote icon={Shield01Icon}>Only owners and admins add and change secrets. Runs get them when they start, never as text.</PageNote>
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
  const lastUsed = lastUsedLabel(secret.lastUsedAt, now);
  return (
    <div role="row" className={cn(LINK_TABLE.row, open && "bg-selected hover:bg-selected")}>
      <div role="cell" className="flex min-w-0 flex-[1.5] items-center gap-3">
        <SecretTile name={secret.name} />
        <div className="flex min-w-0 flex-col gap-0.5">
          <Link
            {...at.settings("secrets")}
            search={{ secret: secret.id }}
            replace
            aria-current={open ? "true" : undefined}
            onPointerEnter={showCutText}
            className="flex min-w-0 font-medium text-foreground outline-none after:absolute after:inset-0"
          >
            <span {...CUT} className="truncate">
              {secret.name}
            </span>
          </Link>
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span aria-label="Value hidden" className="shrink-0 tracking-[0.1em]">
              ••••••••
            </span>
            <span className="truncate">{savedLine(secret, now)}</span>
          </span>
          <NarrowLine under={760}>
            {scopeText(secret.scope)} · {usesSummary(secret)}
            <span className="hidden @max-[620px]/page:inline"> · {secret.lastUsedAt ? lastUsed : "Not used yet"}</span>
          </NarrowLine>
        </div>
      </div>
      <div role="cell" className={cn("flex", WORKS_COLUMN)}>
        <ScopeChip scope={secret.scope} workspace={workspace} team={team} />
      </div>
      <div role="cell" className={cn("flex", RUNS_COLUMN)}>
        <UseChips secret={secret} />
      </div>
      <div role="cell" className={cn("text-xs", USED_COLUMN, secret.lastUsedAt ? "text-foreground" : "text-muted-foreground")}>
        {lastUsed}
      </div>
      <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </div>
  );
}
