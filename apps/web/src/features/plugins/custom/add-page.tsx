import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Field, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { Add01Icon, ComputerIcon, Globe02Icon, HugeiconsIcon, Key01Icon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at } from "@/lib/links";
import { isDesktop } from "@/features/desktop/bridge";
import { Segmented } from "@/features/settings/segmented";
import { PluginsCrumbs } from "../discover/page-bits";
import type { Rule, UsedByEntry } from "../types";
import { everyTeamEntry, TeamChip, toggleEntry, UsedByMenu, useUsedByChoices } from "../used-by";
import { mcpServersApi, policyModeQuery, useAddServer, useCheckServer, useRemoveServer, useUpdateServer } from "./api";
import { LocalServerForm } from "./local/local-form";
import { useServerSignIn } from "./sign-in";
import { ToolList, type ToolRowData } from "./tool-list";
import { nameFromUrl, nameProblem, SHARING_CHOICES, signedInLine, startingRule, urlProblem } from "./tools";
import type { McpAuth, McpCheckResult, McpServer, McpServerInput, McpServerPage, McpSharing } from "./types";

const AUTH_OPTIONS: ReadonlyArray<{ value: McpAuth; label: string }> = [
  { value: "none", label: "None" },
  { value: "key", label: "A key" },
  { value: "oauth", label: "Sign in" },
];

/**
 * Add a custom plugin (P21, P21b; governance contract, "3. Custom MCP servers, remote"): a server on
 * the web by its URL, or one on this computer (the desktop app only). Check server finds its name,
 * how it signs in and its tools, each with the rule it starts with; a server that lists tools only
 * after a sign-in offers "Sign in to …" (the server is added then, so the sign-in has somewhere to
 * land) or "Add without seeing its tools". In a workspace that allows only approved plugins, a
 * member's Add asks an owner or admin.
 */
export function AddCustomPluginPage() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const formId = useId();
  const member = workspace.role === "member";
  const policy = useQuery({ ...policyModeQuery(workspace.id), enabled: member });
  const asks = member && policy.data === "approved";
  const desktop = isDesktop();
  const [where, setWhere] = useState<"web" | "local">("web");

  const [url, setUrl] = useState("");
  const [urlError, setUrlError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [auth, setAuth] = useState<McpAuth>("none");
  const [key, setKey] = useState("");
  const [sharing, setSharing] = useState<McpSharing>(member ? "only_me" : "each_person");
  const [usedBy, setUsedBy] = useState<UsedByEntry[]>([]);
  const [usedByError, setUsedByError] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, Rule>>({});
  const [checked, setChecked] = useState<{ url: string; result: McpCheckResult } | null>(null);
  /** The server, once made: Sign in makes it before the last step. */
  const [created, setCreated] = useState<McpServer | null>(null);
  const [signedIn, setSignedIn] = useState<McpServerPage | null>(null);

  const check = useCheckServer(workspace.id);
  const add = useAddServer(workspace.id);
  const update = useUpdateServer(workspace.id);
  const remove = useRemoveServer(workspace.id);
  const signIn = useServerSignIn(workspace.id, (page) => {
    setSignedIn(page);
    setOverrides({});
  });

  // Every team folder starts on (the ones a member is in, for a member), as a new account's do.
  const { choices, teamOf } = useUsedByChoices(workspace.id);
  const everyTeam = everyTeamEntry(choices, workspace.role !== "member");
  useEffect(() => {
    if (everyTeam.length && usedBy.length === 0) setUsedBy(everyTeam);
  }, [everyTeam.map((entry) => entry.teamId).join(",")]);

  const current = checked && checked.url === url.trim() ? checked.result : null;
  const tools: ToolRowData[] = signedIn ? signedIn.tools : (current?.tools ?? []);
  const rules = useMemo(() => {
    const base = Object.fromEntries(tools.map((tool) => [tool.name, tool.rule ?? startingRule(tool)]));
    return { ...base, ...overrides };
  }, [tools, overrides]);
  const shownName = name.trim() || current?.name || "this server";
  const needsSignIn = !!current?.reachable && current.needsSignInForTools && !signedIn;

  const runCheck = () => {
    const problem = urlProblem(url);
    setUrlError(problem);
    if (problem) return;
    check.mutate(
      { url, ...(auth === "key" && key ? { auth: "key" as const, key } : {}) },
      {
        onSuccess: (result) => {
          setChecked({ url: url.trim(), result });
          setOverrides({});
          if (!result.reachable) return;
          if (!nameTouched) setName(result.name?.trim() || nameFromUrl(url));
          setAuth(result.auth);
        },
        onError: (error) => setUrlError(error instanceof Error ? error.message : "Couldn’t check the server."),
      },
    );
  };

  const valid = () => {
    const problem = nameProblem(name);
    setNameError(problem);
    const folders = sharing !== "only_me" && usedBy.length === 0;
    setUsedByError(folders);
    return !problem && !folders && !!current?.reachable;
  };

  const input = (withTools: boolean): McpServerInput => ({
    url: url.trim(),
    name: name.trim(),
    auth,
    ...(auth === "key" && key ? { key } : {}),
    sharing,
    ...(sharing === "only_me" ? {} : { usedBy: usedBy.map(({ teamId, folder }) => ({ teamId, folder })) }),
    ...(withTools && tools.length ? { tools: rules } : {}),
  });

  const onAddError = (error: unknown) => {
    if (isApiError(error, "conflict") || isApiError(error, "name_taken")) setNameError("A plugin here already has that name.");
    else toast.error("Couldn’t add it", { description: error instanceof Error ? error.message : undefined });
  };

  const finish = (server: McpServer) => {
    if (server.status === "pending_approval") toast.success("Asked an owner or admin", { description: `You get an Inbox item when they approve ${server.name}.` });
    else toast.success(`Added ${server.name}`);
    void navigate(at.customPlugin(server));
  };

  const submit = (withTools = true) => {
    if (!valid()) return;
    if (created) {
      update.mutate(
        { serverId: created.id, patch: { name: name.trim(), sharing, ...(sharing === "only_me" ? {} : { usedBy: usedBy.map(({ teamId, folder }) => ({ teamId, folder })) }), ...(withTools ? { toolRules: rules } : {}) } },
        { onSuccess: () => finish({ ...created, name: name.trim() }), onError: onAddError },
      );
      return;
    }
    add.mutate(input(withTools), { onSuccess: finish, onError: onAddError });
  };

  const startSignIn = () => {
    if (!valid()) return;
    void signIn.start(async () => {
      if (created) return created.id;
      try {
        const server = await mcpServersApi.add(workspace.id, input(false));
        setCreated(server);
        return server.id;
      } catch (error) {
        onAddError(error);
        throw error;
      }
    });
  };

  const cancel = () => {
    // A server made for the sign-in, then left: take it away again.
    if (created) remove.mutate(created.id);
    void navigate(at.plugins());
  };

  const busy = add.isPending || update.isPending;
  const ready = !!current?.reachable && !needsSignIn;

  return (
    <ShortcutScope page className="@container flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <PluginsCrumbs trail={[{ label: "Add a custom plugin" }]} />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-8 pb-16 @lg:px-8">
        <div className="mx-auto flex w-full max-w-[720px] min-w-0 flex-col gap-6">
          <header className="flex flex-col gap-1">
            <h1 className="text-[26px] leading-8 font-semibold tracking-[-0.02em] text-foreground">Add a custom plugin</h1>
            <p className="text-sm text-muted-foreground">Connect any MCP server your team uses. Agents get its tools, under the same rules as every other plugin.</p>
          </header>

          <div role="radiogroup" aria-label="Where it runs" className="grid grid-cols-1 gap-3 @xl:grid-cols-2">
            <WhereCard checked={where === "web"} icon={Globe02Icon} title="A server on the web" line="By its URL. Agents in chats, tasks and routines can use it." onCheck={() => setWhere("web")} />
            <WhereCard
              checked={where === "local"}
              disabled={!desktop}
              icon={ComputerIcon}
              title="On this computer"
              line={desktop ? "A command the desktop app starts. Only agents on this computer use it." : "Open the desktop app to add one."}
              onCheck={() => setWhere("local")}
            />
          </div>

          {where === "local" ? (
            <LocalServerForm onCancel={() => setWhere("web")} onSaved={() => void navigate(at.plugins())} />
          ) : (
            <form
              id={formId}
              className="flex flex-col gap-6"
              onSubmit={(event) => {
                event.preventDefault();
                if (!current) runCheck();
                else if (ready) submit();
              }}
            >
              <Field>
                <FieldLabel htmlFor={`${formId}-url`}>Server URL</FieldLabel>
                <div className="flex gap-2">
                  <Input
                    id={`${formId}-url`}
                    value={url}
                    autoFocus
                    spellCheck={false}
                    autoComplete="off"
                    placeholder="https://mcp.acme.example/mcp"
                    aria-invalid={!!urlError || current?.reachable === false || undefined}
                    disabled={!!created}
                    className="font-mono text-[13px]"
                    onChange={(event) => {
                      setUrl(event.target.value);
                      setUrlError(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        runCheck();
                      }
                    }}
                  />
                  <Button type="button" variant="outline" size="lg" loading={check.isPending} disabled={!!created} onClick={runCheck}>
                    Check server
                  </Button>
                </div>
                {urlError ? <FieldError>{urlError}</FieldError> : null}
                {current && !current.reachable ? <FieldError>{current.message?.trim() || "The server didn’t answer at that URL."}</FieldError> : null}
              </Field>

              <div className="grid grid-cols-1 gap-4 @xl:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor={`${formId}-name`}>Name</FieldLabel>
                  <Input
                    id={`${formId}-name`}
                    value={name}
                    maxLength={60}
                    placeholder="Acme CRM"
                    aria-invalid={!!nameError || undefined}
                    onChange={(event) => {
                      setName(event.target.value);
                      setNameTouched(true);
                      setNameError(null);
                    }}
                  />
                  {nameError ? <FieldError>{nameError}</FieldError> : null}
                </Field>
                <Field>
                  <span className="text-sm font-medium text-foreground">
                    How it signs in{current?.reachable ? <span className="font-normal text-muted-foreground"> · found by Check server</span> : null}
                  </span>
                  <Segmented
                    value={auth}
                    options={AUTH_OPTIONS}
                    label="How it signs in"
                    disabled={!!created}
                    onChange={setAuth}
                    className="h-8 w-full [&>label]:flex-1 [&>label]:justify-center"
                  />
                </Field>
              </div>

              {auth === "key" ? (
                <Field>
                  <FieldLabel htmlFor={`${formId}-key`}>Key</FieldLabel>
                  <Input id={`${formId}-key`} type="password" autoComplete="off" value={key} disabled={!!created} placeholder="Paste the server’s key" onChange={(event) => setKey(event.target.value)} />
                  <p className="text-xs text-muted-foreground">Sent to the server with every call, as its Authorization header. Check server again with it to see the tools.</p>
                </Field>
              ) : null}

              <section aria-label="Who uses it" className="flex flex-col gap-2">
                <h2 className="text-sm font-medium text-foreground">Who uses it</h2>
                <div role="radiogroup" aria-label="Who uses it" className="flex flex-col overflow-hidden rounded-[10px] border border-border">
                  {SHARING_CHOICES.map((choice) => {
                    const on = sharing === choice.value;
                    return (
                      <div key={choice.value} data-sharing={choice.value} className={cn("flex flex-col gap-2 border-b border-border px-4 py-3 last:border-b-0", on && "bg-sidebar")}>
                        <button type="button" role="radio" aria-checked={on} onClick={() => setSharing(choice.value)} className="flex items-start gap-3 text-left outline-none">
                          <RadioDot on={on} />
                          <span className="flex min-w-0 flex-col gap-0.5">
                            <span className="text-sm text-foreground">{choice.title}</span>
                            <span className="text-xs text-muted-foreground">{choice.line}</span>
                          </span>
                        </button>
                        {on && choice.value !== "only_me" ? (
                          <div className={cn("flex flex-wrap items-center gap-1.5 pl-7", usedByError && "text-destructive")}>
                            <span className="text-xs text-muted-foreground">For</span>
                            {usedBy.map((entry) => (
                              <TeamChip key={`${entry.teamId}:${entry.folder ?? ""}`} entry={entry} team={teamOf(entry.teamId)} className="border border-border bg-background" onRemove={() => setUsedBy(toggleEntry(usedBy, entry))} />
                            ))}
                            <UsedByMenu
                              value={usedBy}
                              choices={choices}
                              onToggle={(entry) => {
                                setUsedBy(toggleEntry(usedBy, entry));
                                setUsedByError(false);
                              }}
                              trigger={
                                <button type="button" className="flex h-6 items-center gap-1 rounded-sm px-1 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
                                  <HugeiconsIcon icon={Add01Icon} strokeWidth={2} aria-hidden className="size-3" />
                                  Add a folder
                                </button>
                              }
                            />
                            {usedByError ? <span className="text-xs text-destructive">Pick at least one folder.</span> : null}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </section>

              {needsSignIn && auth === "oauth" ? (
                <SignInFirst
                  name={shownName}
                  starting={signIn.starting || add.isPending}
                  waiting={signIn.waiting}
                  blocked={signIn.blocked}
                  timedOut={signIn.timedOut}
                  error={signIn.error}
                  onSignIn={startSignIn}
                  onReopen={signIn.reopen}
                  onAddWithout={() => submit(false)}
                />
              ) : current?.reachable && current.needsSignInForTools && auth === "key" && !signedIn ? (
                <p className="rounded-[10px] bg-sidebar px-4 py-3 text-xs text-muted-foreground">Paste its key and check the server again to see its tools.</p>
              ) : null}

              {(current?.reachable || signedIn) && tools.length > 0 ? (
                <section aria-label="Tools" className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-foreground">
                      <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-success" />
                      {signedIn ? signedInLine(signedIn.myConnection, tools.length) : `Found ${tools.length.toLocaleString("en-US")} ${tools.length === 1 ? "tool" : "tools"}`}
                    </span>
                    <span className="text-xs text-muted-foreground">Starting rules from what each tool says it does</span>
                  </div>
                  <ToolList tools={tools} rules={rules} canManage busy={busy} onPick={(tool, rule) => setOverrides((previous) => ({ ...previous, [tool.name]: rule }))} />
                </section>
              ) : current?.reachable && !current.needsSignInForTools && tools.length === 0 ? (
                <p className="text-xs text-muted-foreground">The server answered but lists no tools yet. Add it, and its tools show up for review when it lists some.</p>
              ) : null}

              <footer className="flex flex-wrap items-center gap-3 pt-2">
                <p className="min-w-0 flex-1 basis-64 text-xs text-muted-foreground">
                  {asks ? `${workspace.name} allows only approved plugins: an owner or admin approves it first, and you get an Inbox item when they do.` : null}
                </p>
                <Button type="button" variant="outline" size="lg" onClick={cancel}>
                  Cancel
                </Button>
                <Button type="submit" size="lg" loading={busy} disabled={!ready || signIn.waiting}>
                  {asks ? `Ask to add ${shownName}` : `Add ${name.trim() || "plugin"}`}
                </Button>
              </footer>
            </form>
          )}
        </div>
      </div>
    </ShortcutScope>
  );
}

function RadioDot({ on }: { on: boolean }) {
  return on ? (
    <span aria-hidden className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-primary">
      <span className="size-1.5 rounded-full bg-white" />
    </span>
  ) : (
    <span aria-hidden className="mt-0.5 size-4 shrink-0 rounded-full border-[1.5px] border-border-focus" />
  );
}

function WhereCard({ checked, disabled = false, icon, title, line, onCheck }: { checked: boolean; disabled?: boolean; icon: typeof Globe02Icon; title: string; line: string; onCheck: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      aria-disabled={disabled || undefined}
      onClick={() => !disabled && onCheck()}
      className={cn(
        "flex min-w-0 items-start gap-3 rounded-[10px] border p-4 text-left outline-none transition-colors",
        checked ? "border-primary bg-primary/5" : "border-border hover:border-border-focus focus-visible:border-border-focus",
        disabled && "cursor-not-allowed hover:border-border",
      )}
    >
      <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className={cn("mt-0.5 size-4 shrink-0", checked ? "text-primary" : "text-foreground", disabled && "text-muted-foreground")} />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className={cn("text-sm", disabled ? "text-muted-foreground" : "text-foreground")}>{title}</span>
        <span className="text-xs text-muted-foreground">{line}</span>
      </span>
    </button>
  );
}

/**
 * P21b: the server lists its tools only after a sign-in. Sign in once to see them and set their
 * rules, or add it without them: its tools then appear when the first person signs in, off until
 * an owner or admin reviews them.
 */
export function SignInFirst({
  name,
  starting,
  waiting,
  blocked,
  timedOut,
  error,
  onSignIn,
  onReopen,
  onAddWithout,
}: {
  name: string;
  starting: boolean;
  waiting: boolean;
  blocked: boolean;
  timedOut: boolean;
  error: string | null;
  onSignIn: () => void;
  onReopen: () => void;
  onAddWithout: () => void;
}) {
  return (
    <section aria-label={`${name} shows its tools after you sign in`} className="flex flex-col gap-4 rounded-[10px] border border-border p-5">
      <div className="flex items-start gap-3">
        <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <HugeiconsIcon icon={Key01Icon} strokeWidth={1.75} className="size-4" />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="text-[15px] leading-[22px] font-semibold text-foreground">{name} shows its tools after you sign in</h2>
          <p className="text-sm text-muted-foreground">The server answered and asks for a sign-in before it lists anything. Sign in once to see its tools and set their rules.</p>
        </div>
      </div>
      <div className="flex flex-col gap-1.5 rounded-md bg-sidebar px-3.5 py-3 text-xs text-muted-foreground">
        <p>
          <span className="font-medium text-foreground">Each person signs in:</span> your sign-in becomes your own connection.
        </p>
        <p>
          <span className="font-medium text-foreground">Shared with the team:</span> your sign-in is the one the folders use.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" size="lg" loading={starting} disabled={waiting} onClick={onSignIn}>
          {waiting ? `Waiting for ${name}…` : `Sign in to ${name}`}
        </Button>
        {waiting ? (
          <Button type="button" variant="link" onClick={onReopen}>
            {blocked ? "Open the sign-in" : "Open the sign-in again"}
          </Button>
        ) : (
          <Button type="button" variant="link" onClick={onAddWithout}>
            Add without seeing its tools
          </Button>
        )}
      </div>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      {timedOut ? <p className="text-xs text-warning">No sign-in came back. Try again, or add it without seeing its tools.</p> : null}
      <p className="text-xs text-muted-foreground">Added without them, its tools appear when the first person signs in and stay off until an owner or admin reviews them.</p>
    </section>
  );
}
