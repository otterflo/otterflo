import { useQuery } from "@tanstack/react-query";
import { useId, useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@otterflo/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import {
  CancelCircleIcon,
  Folder01Icon,
  FolderGitIcon,
  HugeiconsIcon,
  KanbanIcon,
  MessageCircleIcon,
  RepeatIcon,
  VaultIcon,
  ViewIcon,
  ViewOffSlashIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import type { WorkspaceSummary } from "@/lib/api/types";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { routinesQuery } from "@/features/routines/api";
import { projectsQuery } from "@/features/tasks/queries";
import { reposQuery, useCreateSecret, useUpdateSecret } from "./api";
import {
  createBody,
  editBody,
  emptyForm,
  errorField,
  folderOptions,
  formFor,
  formProblems,
  normalizeName,
  NAME_MAX,
  tasksLabel,
  VALUE_MAX,
  type FolderOption,
  type FormErrors,
  type SecretForm,
} from "./format";
import { PathText, type ScopeTeam } from "./secret-bits";
import { SECRET_USES, type RepoMount, type ScopeKind, type Secret, type SecretUse } from "./types";

/*
 * Add a secret (W117b): its name, its value (shown only while typed), where it works and which
 * runs may use it. The same dialog, without Name and Value, is W117c's "Change". Save ⌘↵.
 */

export type SecretDialogState = { mode: "create" } | { mode: "edit"; secret: Secret; focus: "scope" | "uses" };

export function SecretDialog({
  state,
  workspace,
  onClose,
  onSaved,
}: {
  state: SecretDialogState | null;
  workspace: Pick<WorkspaceSummary, "id" | "name" | "logo" | "color">;
  onClose: () => void;
  /** The secret as the API saved it: the page opens it on the right (W117c). */
  onSaved: (secret: Secret) => void;
}) {
  // Keep the last state on screen while the dialog closes.
  const shown = useRef<SecretDialogState | null>(null);
  if (state) shown.current = state;
  const current = state ?? shown.current;
  return (
    <Dialog open={state !== null} onOpenChange={(open) => !open && onClose()}>
      {current ? (
        <SecretDialogContent
          key={current.mode === "edit" ? `${current.secret.id}:${current.focus}` : "create"}
          state={current}
          workspace={workspace}
          onClose={onClose}
          onSaved={onSaved}
        />
      ) : null}
    </Dialog>
  );
}

function SecretDialogContent({
  state,
  workspace,
  onClose,
  onSaved,
}: {
  state: SecretDialogState;
  workspace: Pick<WorkspaceSummary, "id" | "name" | "logo" | "color">;
  onClose: () => void;
  onSaved: (secret: Secret) => void;
}) {
  const editing = state.mode === "edit" ? state.secret : null;
  const create = useCreateSecret(workspace.id);
  const update = useUpdateSecret(workspace.id);
  const [form, setForm] = useState<SecretForm>(() => (editing ? formFor(editing) : emptyForm()));
  const [errors, setErrors] = useState<FormErrors>({});
  const teams = useQuery(teamsQuery(workspace.id));
  const projects = useQuery(projectsQuery(workspace.id));
  const repos = useQuery(reposQuery(workspace.id));
  const routines = useQuery({ ...routinesQuery(workspace.id), refetchInterval: false });
  const busy = create.isPending || update.isPending;

  const change = (next: Partial<SecretForm>, clear: Array<keyof FormErrors>) => {
    setForm((previous) => ({ ...previous, ...next }));
    if (clear.some((field) => errors[field])) setErrors((previous) => ({ ...previous, ...Object.fromEntries(clear.map((field) => [field, undefined])) }));
  };

  async function submit() {
    const problems = formProblems(form, { name: !editing, value: !editing, scope: true, uses: true });
    if (Object.values(problems).some(Boolean)) {
      setErrors(problems);
      return;
    }
    setErrors({});
    try {
      if (editing) {
        const body = editBody(form, editing);
        const saved = Object.keys(body).length ? await update.mutateAsync({ secretId: editing.id, input: body }) : editing;
        onSaved(saved);
      } else {
        // The panel that opens says "Saved" (W117c).
        onSaved(await create.mutateAsync(createBody(form)));
      }
      onClose();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Something went wrong. Try again.";
      const field = errorField(error);
      setErrors({ [editing && (field === "name" || field === "value") ? "form" : field]: message });
    }
  }

  const teamList: ScopeTeam[] = teams.data ?? [];
  const folders = folderOptions(teamList, projects.data ?? []);
  const repoList = repos.data ?? [];

  return (
    <DialogContent className="gap-0 p-0 sm:max-w-[600px]">
      <div className="flex items-start gap-3 px-5 pt-5 pb-1 pr-12">
        <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-md bg-tint">
          <HugeiconsIcon icon={VaultIcon} strokeWidth={1.5} className="size-[18px] text-primary" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <DialogTitle className="font-sans text-base leading-[22px] tracking-normal">
            {editing ? `Change ${editing.name}` : "Add a secret"}
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {editing
              ? "Where it works and which runs get it. Its value stays as it is."
              : "Runs get it when they start. Nobody sees the value after you save, you included."}
          </DialogDescription>
        </div>
      </div>
      <form
        id="secret-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        className="flex flex-col"
      >
        {editing ? null : (
          <div className="flex gap-3 px-5 pt-4 pb-1">
            <NameField value={form.name} error={errors.name} onChange={(name) => change({ name }, ["name"])} />
            <ValueField value={form.value} error={errors.value} onChange={(value) => change({ value }, ["value"])} />
          </div>
        )}
        <ScopeField
          form={form}
          workspace={workspace}
          teams={teamList}
          folders={folders}
          repos={repoList}
          reposUnavailable={repos.isError}
          error={errors.scope}
          autoFocus={state.mode === "edit" && state.focus === "scope"}
          onChange={(next) => change(next, ["scope"])}
        />
        <UsesField
          form={form}
          routines={routines.data ?? []}
          error={errors.uses}
          autoFocus={state.mode === "edit" && state.focus === "uses"}
          onChange={(next) => change(next, ["uses"])}
        />
        {errors.form ? <p className="px-5 pt-3 text-xs text-destructive">{errors.form}</p> : null}
      </form>
      <div className="mt-4 flex items-center gap-2 rounded-b-xl border-t border-border bg-sidebar px-5 py-3">
        <HugeiconsIcon icon={ViewOffSlashIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">
          {editing ? "The value stays hidden for good." : "After saving, the value is hidden for good."}
        </span>
        <DialogClose render={<Button variant="outline" disabled={busy} />}>Cancel</DialogClose>
        <Button type="submit" form="secret-form" shortcut="mod+enter" loading={busy}>
          {editing ? "Save" : "Save secret"}
        </Button>
      </div>
    </DialogContent>
  );
}

// Name and value -----------------------------------------------------------------------------

function NameField({ value, error, onChange }: { value: string; error?: string; onChange: (name: string) => void }) {
  const id = useId();
  return (
    <div className="flex w-[220px] shrink-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-foreground">
        Name
      </label>
      <Input
        id={id}
        autoFocus
        autoComplete="off"
        spellCheck={false}
        placeholder="STRIPE_SECRET_KEY"
        maxLength={NAME_MAX}
        value={value}
        aria-invalid={error ? true : undefined}
        onChange={(event) => onChange(normalizeName(event.target.value))}
        className="font-mono"
      />
      <FieldError>{error}</FieldError>
    </div>
  );
}

/**
 * The value (W117b): dots unless the eye is open, and only while it is typed. Nothing fills it in
 * again: the value is never sent back.
 */
export function ValueField({
  value,
  error,
  onChange,
  label = "Value",
  autoFocus = false,
  className,
}: {
  value: string;
  error?: string;
  onChange: (value: string) => void;
  label?: string;
  autoFocus?: boolean;
  className?: string;
}) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  return (
    <div className={cn("flex min-w-0 flex-1 flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-medium text-foreground">
        {label}
      </label>
      <InputGroup size="lg">
        <InputGroupInput
          id={id}
          type={visible ? "text" : "password"}
          autoFocus={autoFocus}
          autoComplete="new-password"
          spellCheck={false}
          data-1p-ignore
          data-lpignore="true"
          maxLength={VALUE_MAX + 2}
          value={value}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-hint`}
          onChange={(event) => onChange(event.target.value)}
          className={cn(!visible && value && "tracking-[0.12em]")}
        />
        <InputGroupAddon align="end">
          <button
            type="button"
            aria-label={visible ? "Hide the value" : "Show the value"}
            aria-pressed={visible}
            onClick={() => setVisible((shown) => !shown)}
            className="flex size-5 items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
          >
            <HugeiconsIcon icon={visible ? ViewIcon : ViewOffSlashIcon} strokeWidth={1.75} className="size-4" />
          </button>
        </InputGroupAddon>
      </InputGroup>
      {error ? (
        <FieldError>{error}</FieldError>
      ) : (
        <span id={`${id}-hint`} className="text-xs text-muted-foreground">
          {value ? "Pasted. Shown once, while you type." : "Paste it here. It shows only while you type."}
        </span>
      )}
    </div>
  );
}

// Works in ----------------------------------------------------------------------------------

const SCOPE_OPTIONS: ReadonlyArray<{ value: ScopeKind; label: string }> = [
  { value: "workspace", label: "Whole workspace" },
  { value: "folder", label: "A folder" },
  { value: "repo", label: "A repo" },
];

export function ScopeField({
  form,
  workspace,
  teams,
  folders,
  repos,
  reposUnavailable,
  error,
  autoFocus,
  onChange,
}: {
  form: SecretForm;
  workspace: Pick<WorkspaceSummary, "name" | "logo" | "color">;
  teams: readonly ScopeTeam[];
  folders: readonly FolderOption[];
  repos: readonly RepoMount[];
  reposUnavailable: boolean;
  error?: string;
  autoFocus: boolean;
  onChange: (next: Partial<SecretForm>) => void;
}) {
  const labelId = useId();
  const name = useId();
  const teamOf = (teamId: string) => teams.find((team) => team.id === teamId) ?? null;
  return (
    <div className="flex flex-col gap-2 px-5 pt-4 pb-1">
      <span id={labelId} className="text-sm font-medium text-foreground">
        Works in
      </span>
      <div className="flex flex-wrap items-center gap-2.5">
        <div role="radiogroup" aria-labelledby={labelId} className="flex gap-0.5 rounded-md bg-muted p-[3px]">
          {SCOPE_OPTIONS.map((option) => {
            const checked = form.scope === option.value;
            return (
              <label
                key={option.value}
                className={cn(
                  "flex h-7 cursor-default items-center gap-1.5 rounded-sm border border-transparent px-2.5 text-sm whitespace-nowrap text-muted-foreground transition-colors select-none hover:text-foreground has-[:focus-visible]:border-border-focus",
                  checked && "bg-background font-medium text-foreground shadow-xs dark:bg-accent",
                )}
              >
                <input
                  type="radio"
                  name={name}
                  value={option.value}
                  checked={checked}
                  autoFocus={autoFocus && checked}
                  onChange={() => onChange({ scope: option.value })}
                  className="sr-only"
                />
                {option.value === "workspace" ? (
                  <WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={16} className="size-3.5 rounded-[3px]" />
                ) : (
                  <HugeiconsIcon
                    icon={option.value === "repo" ? FolderGitIcon : Folder01Icon}
                    strokeWidth={1.75}
                    aria-hidden
                    className={cn("size-3.5 shrink-0", checked ? "text-foreground" : "text-muted-foreground")}
                  />
                )}
                {option.label}
              </label>
            );
          })}
        </div>
        {form.scope === "folder" ? (
          <PathSelect
            label="Folder"
            value={form.folderPath}
            placeholder={folders.length ? "Pick a folder" : "No folders yet"}
            options={folders.map((folder) => ({ value: folder.path, path: folder.path, team: teamOf(folder.teamId) }))}
            invalid={Boolean(error)}
            onChange={(folderPath) => onChange({ folderPath })}
          />
        ) : form.scope === "repo" ? (
          <PathSelect
            label="Repo"
            value={form.mountId}
            placeholder={repos.length ? "Pick a repo" : reposUnavailable ? "GitHub isn’t set up" : "No repos in Files yet"}
            options={repos.map((repo) => ({ value: repo.id, path: repo.path, team: teamOf(repo.teamId) }))}
            invalid={Boolean(error)}
            onChange={(mountId) => onChange({ mountId })}
          />
        ) : null}
      </div>
      <FieldError>{error}</FieldError>
    </div>
  );
}

/** The picker beside the segments: a team's square, the path's lead in gray and its last name. */
function PathSelect({
  label,
  value,
  placeholder,
  options,
  invalid,
  onChange,
}: {
  label: string;
  value: string | null;
  placeholder: string;
  options: ReadonlyArray<{ value: string; path: string; team: ScopeTeam | null }>;
  invalid: boolean;
  onChange: (value: string) => void;
}) {
  const byValue = new Map(options.map((option) => [option.value, option]));
  const row = (option: { path: string; team: ScopeTeam | null }) => (
    <span className="flex min-w-0 items-center gap-1.5">
      <TeamFolderSquare team={option.team} size={16} />
      <PathText path={option.path} className="text-sm" />
    </span>
  );
  return (
    <Select
      value={value}
      disabled={options.length === 0}
      onValueChange={(next) => next !== null && onChange(String(next))}
      items={Object.fromEntries(options.map((option) => [option.value, option.path]))}
    >
      <SelectTrigger aria-label={label} aria-invalid={invalid || undefined} size="lg" className="max-w-[300px] min-w-0">
        <SelectValue placeholder={placeholder}>
          {(key: string | null) => {
            const option = key ? byValue.get(key) : undefined;
            return option ? row(option) : <span className="text-muted-foreground">{placeholder}</span>;
          }}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {row(option)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// Runs that may use it ----------------------------------------------------------------------

const USE_ICONS: Record<SecretUse, IconSvgElement> = {
  tasks_that_change_it: KanbanIcon,
  fixing_failed_checks: CancelCircleIcon,
  routines: RepeatIcon,
  chats: MessageCircleIcon,
};

export function UsesField({
  form,
  routines,
  error,
  autoFocus,
  onChange,
}: {
  form: SecretForm;
  routines: ReadonlyArray<{ id: string; name: string }>;
  error?: string;
  autoFocus: boolean;
  onChange: (next: Partial<SecretForm>) => void;
}) {
  const labelId = useId();
  const toggle = (use: SecretUse, on: boolean) =>
    onChange({ uses: on ? [...new Set([...form.uses, use])] : form.uses.filter((item) => item !== use) });
  const labels: Record<SecretUse, string> = {
    tasks_that_change_it: tasksLabel(form.scope),
    fixing_failed_checks: "Fixing a failed check",
    routines: "Routines",
    chats: "Chats",
  };
  const hints: Partial<Record<SecretUse, ReactNode>> = {
    ...(form.scope === "repo" ? { tasks_that_change_it: "tests need it" } : {}),
    routines: <RoutinePicker routines={routines} form={form} onChange={onChange} />,
    chats: "would ask a person each time",
  };
  return (
    <div className="flex flex-col gap-2 px-5 pt-4 pb-1">
      <span id={labelId} className="text-sm font-medium text-foreground">
        Runs that may use it
      </span>
      <div role="group" aria-labelledby={labelId} className="flex flex-col rounded-md border border-border">
        {SECRET_USES.map((use, index) => {
          const id = `secret-use-${use}`;
          return (
            <div key={use} className="flex items-center gap-2.5 border-b border-border px-3 py-2.5 last:border-b-0">
              <Checkbox
                id={id}
                autoFocus={autoFocus && index === 0}
                checked={form.uses.includes(use)}
                onCheckedChange={(checked) => toggle(use, checked === true)}
                aria-invalid={error ? true : undefined}
              />
              <HugeiconsIcon
                icon={USE_ICONS[use]}
                strokeWidth={1.5}
                aria-hidden
                className={cn("size-4 shrink-0", form.uses.includes(use) ? "text-foreground" : "text-muted-foreground")}
              />
              <label htmlFor={id} className="min-w-0 flex-1 text-sm text-foreground">
                {labels[use]}
              </label>
              {hints[use] ? <span className="shrink-0 text-xs text-muted-foreground">{hints[use]}</span> : null}
            </div>
          );
        })}
      </div>
      <FieldError>{error}</FieldError>
    </div>
  );
}

/**
 * "Pick routines": every routine, or some by name. Picking one turns Routines on. (Not drawn on
 * W117b beyond its link: a checkbox menu, as the invite dialog's teams.)
 */
function RoutinePicker({
  routines,
  form,
  onChange,
}: {
  routines: ReadonlyArray<{ id: string; name: string }>;
  form: SecretForm;
  onChange: (next: Partial<SecretForm>) => void;
}) {
  const picked = form.routineIds;
  const label =
    picked === null || !form.uses.includes("routines")
      ? "Pick routines"
      : picked.length === 1
        ? (routines.find((routine) => routine.id === picked[0])?.name ?? "1 routine")
        : `${picked.length} routines`;
  const withRoutines = (uses: SecretUse[]) => (uses.includes("routines") ? uses : [...uses, "routines" as const]);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="max-w-[180px] truncate rounded-sm text-xs font-medium text-primary outline-none hover:underline focus-visible:underline">
        {label}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuCheckboxItem checked={picked === null} onCheckedChange={(checked) => checked && onChange({ routineIds: null, uses: withRoutines(form.uses) })}>
          <HugeiconsIcon icon={RepeatIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
          Every routine
        </DropdownMenuCheckboxItem>
        {routines.length ? <DropdownMenuSeparator /> : null}
        {routines.map((routine) => (
          <DropdownMenuCheckboxItem
            key={routine.id}
            checked={picked?.includes(routine.id) ?? false}
            onCheckedChange={(checked) => {
              const ids = checked ? [...(picked ?? []), routine.id] : (picked ?? []).filter((id) => id !== routine.id);
              onChange({ routineIds: ids.length ? ids : null, uses: withRoutines(form.uses) });
            }}
          >
            <span className="truncate">{routine.name}</span>
          </DropdownMenuCheckboxItem>
        ))}
        {routines.length === 0 ? <p className="px-2 py-1.5 text-xs text-muted-foreground">No routines yet.</p> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
