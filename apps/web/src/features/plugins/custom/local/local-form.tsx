import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Switch } from "@otterflo/ui/components/switch";
import { Add01Icon, Alert02Icon, Cancel01Icon, ComputerIcon, HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { bridgeErrorMessage } from "@/features/desktop/bridge";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { bridgeErrorField, desktopLocalServers, localServerKeys, type LocalProbeResult, type LocalServer, type LocalServersView } from "./local-bridge";
import { checkForm, emptyForm, formEnvIndex, formFromServer, inputFromForm, newEnvRow, probeLine, type EnvRow, type FormProblem, type LocalForm } from "./local-model";

/*
 * "On this computer" (Paper P21, a1E5G): one of the person's own MCP servers, started by the
 * desktop app for agents on this computer only. Name, the command, its arguments, and its
 * environment with a secret switch per value (secret values stay in the computer's keychain).
 * Test starts it, lists its tools and stops it. Outside the desktop app there is nothing to start
 * it with: the form says to open the app.
 */

const label = "text-[13px] font-medium text-foreground";
const mono = "font-mono text-[13px]";

/** The view of the workspace's servers on this computer, read from the app; null data outside it. */
export function useLocalServers(workspaceId: string, userId: string) {
  const bridge = desktopLocalServers();
  return useQuery<LocalServersView | null>({
    queryKey: localServerKeys.one(userId, workspaceId),
    queryFn: () => (bridge ? bridge.localServers(workspaceId, { userId }) : Promise.resolve(null)),
    enabled: bridge !== null,
  });
}

/** Outside the desktop app (or in one from before local servers): what to do instead. */
export function OpenDesktopHint({ className }: { className?: string }) {
  return (
    <p className={cn("flex items-center gap-2 text-xs text-muted-foreground", className)}>
      <HugeiconsIcon icon={ComputerIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
      Open the desktop app to add one.
    </p>
  );
}

export function LocalServerForm({
  server = null,
  onSaved,
  onCancel,
  className,
}: {
  /** A saved server to edit; none adds a new one. */
  server?: LocalServer | null;
  onSaved?: (server: LocalServer) => void;
  onCancel?: () => void;
  className?: string;
}) {
  const bridge = desktopLocalServers();
  if (!bridge) return <OpenDesktopHint className={className} />;
  return <DesktopForm server={server} onSaved={onSaved} onCancel={onCancel} className={className} />;
}

function DesktopForm({ server, onSaved, onCancel, className }: { server: LocalServer | null; onSaved?: (server: LocalServer) => void; onCancel?: () => void; className?: string }) {
  const { workspace, me } = useActiveWorkspace();
  const userId = me.user.id;
  const bridge = desktopLocalServers()!;
  const queryClient = useQueryClient();
  const view = useLocalServers(workspace.id, userId);
  const [form, setForm] = useState<LocalForm>(() => (server ? formFromServer(server) : emptyForm()));
  const [problem, setProblem] = useState<FormProblem | null>(null);
  const [probe, setProbe] = useState<LocalProbeResult | null>(null);
  const ids = useId();

  const change = (next: Partial<LocalForm>) => {
    setForm((current) => ({ ...current, ...next }));
    setProblem(null);
  };
  const changeRow = (key: string, next: Partial<EnvRow>) => change({ env: form.env.map((row) => (row.key === key ? { ...row, ...next } : row)) });

  const refused = (error: unknown) => {
    const field = bridgeErrorField(error);
    setProblem({ field: field ? formEnvIndex(form, field) : "form", message: bridgeErrorMessage(error) });
  };

  const test = useMutation({
    mutationFn: () => bridge.testLocalServer(workspace.id, inputFromForm(form), { userId, ...(server ? { serverId: server.id } : {}) }),
    onMutate: () => setProbe(null),
    onSuccess: setProbe,
    onError: refused,
  });

  const save = useMutation({
    mutationFn: () => (server ? bridge.updateLocalServer(workspace.id, server.id, inputFromForm(form), { userId }) : bridge.addLocalServer(workspace.id, inputFromForm(form), { userId })),
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: localServerKeys.all });
      onSaved?.(saved);
    },
    onError: refused,
  });

  const others = view.data?.servers ?? [];
  const blocked = view.data ? !view.data.allowed : false;
  const errorOf = (field: string) => (problem?.field === field ? problem.message : null);
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const found = checkForm(form, others, server?.id ?? null);
    if (found) return setProblem(found);
    save.mutate();
  };
  const runTest = () => {
    const found = checkForm(form, [], server?.id ?? null);
    // Test needs no name yet.
    if (found && found.field !== "name") return setProblem(found);
    test.mutate();
  };
  const name = form.name.trim();

  return (
    <form aria-label="An MCP server on this computer" className={cn("flex flex-col gap-4", className)} onSubmit={submit} noValidate>
      {blocked ? (
        <p role="status" className="flex items-start gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2.5 text-xs text-muted-foreground">
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="mt-px size-3.5 shrink-0 text-warning" />
          {workspace.name} doesn’t allow MCP servers on people’s computers. An owner or admin can allow them in the workspace’s plugin policy.
        </p>
      ) : null}
      <Field>
        <FieldLabel htmlFor={`${ids}-name`} className={label}>
          Name
        </FieldLabel>
        <Input id={`${ids}-name`} value={form.name} placeholder="Acme CRM" maxLength={80} aria-invalid={errorOf("name") ? true : undefined} onChange={(event) => change({ name: event.target.value })} />
        {errorOf("name") ? <FieldError>{errorOf("name")}</FieldError> : null}
      </Field>
      <Field>
        <FieldLabel htmlFor={`${ids}-command`} className={label}>
          Command
        </FieldLabel>
        <div className="flex gap-2">
          <Input
            id={`${ids}-command`}
            value={form.command}
            placeholder="npx"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className={mono}
            aria-invalid={errorOf("command") ? true : undefined}
            onChange={(event) => change({ command: event.target.value })}
          />
          <Button type="button" variant="outline" size="lg" className="shrink-0" disabled={test.isPending || form.command.trim() === ""} onClick={runTest}>
            {test.isPending ? <Spinner data-icon="inline-start" /> : null}
            Test
          </Button>
        </div>
        {errorOf("command") ? <FieldError>{errorOf("command")}</FieldError> : <FieldDescription className="text-xs">A program on this computer, such as npx, uvx or docker, or its full path.</FieldDescription>}
      </Field>
      <Field>
        <FieldLabel htmlFor={`${ids}-args`} className={label}>
          Arguments
        </FieldLabel>
        <Input
          id={`${ids}-args`}
          value={form.args}
          placeholder="-y @acme/mcp-server"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          className={mono}
          aria-invalid={errorOf("args") ? true : undefined}
          onChange={(event) => change({ args: event.target.value })}
        />
        {errorOf("args") ? <FieldError>{errorOf("args")}</FieldError> : <FieldDescription className="text-xs">Separated by spaces. Put quotes around one that has spaces.</FieldDescription>}
      </Field>
      <EnvironmentField rows={form.env} problem={problem} onChange={changeRow} onAdd={() => change({ env: [...form.env, newEnvRow()] })} onRemove={(key) => change({ env: form.env.filter((row) => row.key !== key) })} />
      {test.isPending ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Spinner className="size-3.5" />
          Starting it to list its tools…
        </p>
      ) : probe ? (
        <ProbeResultView result={probe} />
      ) : null}
      {problem?.field === "form" ? <FieldError>{problem.message}</FieldError> : null}
      <div className="flex items-center gap-3 pt-1">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">Only agents on this computer see it. Its command and values stay on this computer.</p>
        {onCancel ? (
          <Button type="button" variant="outline" size="lg" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
        <Button type="submit" size="lg" disabled={save.isPending || blocked}>
          {save.isPending ? <Spinner data-icon="inline-start" /> : null}
          {server ? "Save" : name ? `Add ${name.length > 32 ? "it" : name}` : "Add"}
        </Button>
      </div>
    </form>
  );
}

function EnvironmentField({
  rows,
  problem,
  onChange,
  onAdd,
  onRemove,
}: {
  rows: EnvRow[];
  problem: FormProblem | null;
  onChange: (key: string, next: Partial<EnvRow>) => void;
  onAdd: () => void;
  onRemove: (key: string) => void;
}) {
  const ids = useId();
  const rowProblem = problem && /^env\.\d+$/.test(problem.field) ? { index: Number(problem.field.slice(4)), message: problem.message } : null;
  return (
    <div role="group" aria-labelledby={`${ids}-env`} className="flex flex-col gap-1.5">
      <div className="flex items-baseline gap-2">
        <span id={`${ids}-env`} className={label}>
          Environment
        </span>
        <span className="text-xs text-muted-foreground">Secret values stay in this computer’s keychain</span>
      </div>
      {rows.length > 0 ? (
        <ul className="flex flex-col rounded-lg border border-border">
          {rows.map((row, index) => (
            <li key={row.key} className={cn("flex flex-col gap-1 px-2.5 py-2", index > 0 && "border-t border-border")}>
              <div className="flex items-center gap-2">
                <Input
                  aria-label="Name"
                  value={row.name}
                  placeholder="ACME_TOKEN"
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  className={cn(mono, "w-[38%] shrink-0")}
                  aria-invalid={rowProblem?.index === index ? true : undefined}
                  onChange={(event) => onChange(row.key, { name: event.target.value })}
                />
                <Input
                  aria-label={row.name ? `${row.name}’s value` : "Value"}
                  type={row.secret ? "password" : "text"}
                  value={row.value}
                  placeholder={row.secret && row.saved ? "Saved in the keychain" : "Value"}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  autoComplete="off"
                  className={mono}
                  onChange={(event) => onChange(row.key, { value: event.target.value })}
                />
                <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                  <Switch
                    checked={row.secret}
                    aria-label="Secret"
                    onCheckedChange={(secret) => onChange(row.key, secret ? { secret } : { secret, saved: false })}
                  />
                  Secret
                </label>
                <Button type="button" variant="ghost" size="icon" aria-label={row.name ? `Remove ${row.name}` : "Remove"} className="shrink-0 text-muted-foreground" onClick={() => onRemove(row.key)}>
                  <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} aria-hidden />
                </Button>
              </div>
              {rowProblem?.index === index ? <FieldError>{rowProblem.message}</FieldError> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {problem?.field === "env" ? <FieldError>{problem.message}</FieldError> : null}
      <Button type="button" variant="ghost" size="sm" className="self-start text-link" onClick={onAdd}>
        <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" aria-hidden />
        Add a variable
      </Button>
    </div>
  );
}

/** The Test's answer: its tools, or why it didn't start with the end of what it said. */
export function ProbeResultView({ result }: { result: LocalProbeResult }) {
  if (!result.ok) {
    return (
      <div role="alert" className="flex flex-col gap-2">
        <p className="flex items-center gap-2 text-[13px] font-medium text-warning">
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
          {probeLine(result)}
        </p>
        {result.log ? <pre className="max-h-40 overflow-auto rounded-lg border border-border bg-muted/50 px-3 py-2 font-mono text-xs whitespace-pre-wrap text-muted-foreground">{result.log}</pre> : null}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.2} aria-hidden className="size-3.5 shrink-0 text-success" />
        <p className="min-w-0 flex-1 text-[13px] font-medium text-foreground">{probeLine(result)}</p>
        <span className="text-xs text-muted-foreground">Agents here call these tools directly</span>
      </div>
      {result.tools.length > 0 ? (
        <ul className="flex flex-col rounded-lg border border-border">
          {result.tools.map((tool, index) => (
            <li key={tool.name} className={cn("flex min-w-0 flex-col gap-0.5 px-3.5 py-2.5", index > 0 && "border-t border-border")}>
              <span className="truncate font-mono text-[13px] text-foreground">{tool.name}</span>
              {tool.description || tool.title ? <span className="line-clamp-2 text-xs text-muted-foreground">{tool.description ?? tool.title}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
