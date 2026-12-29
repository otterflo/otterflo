import { useEffect, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { PageBody } from "@otterflo/ui/components/page-body";
import { PageTitle, SectionTitle } from "@otterflo/ui/components/page-title";
import { RadioGroup } from "@otterflo/ui/components/radio-group";
import { Segmented } from "@otterflo/ui/components/segmented";
import { SoftPanel } from "@otterflo/ui/components/soft-panel";
import { toast } from "@otterflo/ui/components/sonner";
import { ComputerIcon, Globe02Icon } from "@otterflo/ui/lib/icons";
import { isDesktop } from "@/features/desktop/bridge";
import { ToolPage } from "@/features/tools/tool-page";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { failureText } from "@/lib/http/failure-text";
import { at } from "@/lib/links";
import type { Rule, UsedByEntry } from "../types";
import { everyTeamEntry, UsedByField, useUsedByChoices } from "../used-by";
import { Labeled, SecretInput, WayCard } from "../window-parts";
import { mcpServersApi, policyModeQuery, useAddServer, useCheckServer, useRemoveServer, useReviewTools, useUpdateServer } from "./api";
import { LocalServerForm } from "./local/local-form";
import { useServerSignIn } from "./sign-in";
import { ToolGroups, type ToolRowData } from "./tool-list";
import { nameFromUrl, nameProblem, savesOf, SHARING_CHOICES, signedInLine, toolCount, urlProblem } from "./tools";
import type { McpAuth, McpCheckResult, McpServer, McpServerInput, McpServerPage, McpSharing } from "./types";

const AUTH: ReadonlyArray<{ value: McpAuth; label: string }> = [
  { value: "none", label: "None" },
  { value: "key", label: "A key" },
  { value: "oauth", label: "Sign in" },
];

/**
 * Adds a custom plugin: a server on the web by its address, or one on this computer in the desktop app.
 * "Check server" finds its name, how it signs in and its tools. A server that lists its tools only after a
 * sign-in is added by that sign-in, which needs somewhere to land, or without seeing them.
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
  /** The rules picked here. The other tools keep the ones they start with. */
  const [picked, setPicked] = useState<Record<string, Rule>>({});
  const [checked, setChecked] = useState<{ url: string; result: McpCheckResult } | null>(null);
  /** The server, once made: the sign-in makes it before the last step. */
  const [created, setCreated] = useState<McpServer | null>(null);
  const [signedIn, setSignedIn] = useState<McpServerPage | null>(null);

  const check = useCheckServer(workspace.id);
  const add = useAddServer(workspace.id);
  const update = useUpdateServer(workspace.id);
  const review = useReviewTools(workspace.id);
  const remove = useRemoveServer(workspace.id);
  const signIn = useServerSignIn(workspace.id, (page) => {
    setSignedIn(page);
    setPicked({});
  });

  // Every team folder starts on (the ones a member is in, for a member), as a new account's do.
  const { choices } = useUsedByChoices(workspace.id);
  const everyTeam = everyTeamEntry(choices, workspace.role !== "member");
  useEffect(() => {
    if (everyTeam.length && usedBy.length === 0) setUsedBy(everyTeam);
  }, [everyTeam.map((entry) => entry.teamId).join(",")]);

  const current = checked && checked.url === url.trim() ? checked.result : null;
  const tools: ToolRowData[] = signedIn ? signedIn.tools : (current?.tools ?? []);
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
          setPicked({});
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
    ...(withTools && Object.keys(picked).length ? { tools: picked } : {}),
  });

  const onAddError = (error: unknown) => {
    if (isApiError(error, "conflict") || isApiError(error, "name_taken")) setNameError("A plugin here already has that name.");
    else toast.error("Couldn’t add it", { description: failureText(error, "Try again in a moment.") });
  };

  const finish = (server: McpServer) => {
    if (server.status === "pending_approval") toast.success("Asked an owner or admin", { description: `You get an Inbox item when they approve ${server.name}.` });
    else toast.success(`Added ${server.name}`);
    void navigate(at.customPlugin(server));
  };

  const submit = async (withTools = true) => {
    if (!valid()) return;
    if (!created) return add.mutate(input(withTools), { onSuccess: finish, onError: onAddError });
    const saves = savesOf(withTools ? picked : {}, signedIn?.tools ?? []);
    try {
      await update.mutateAsync({
        serverId: created.id,
        patch: { name: name.trim(), sharing, ...(sharing === "only_me" ? {} : { usedBy: usedBy.map(({ teamId, folder }) => ({ teamId, folder })) }), ...(Object.keys(saves.set).length ? { toolRules: saves.set } : {}) },
      });
      if (Object.keys(saves.review).length) await review.mutateAsync({ serverId: created.id, tools: saves.review });
      finish({ ...created, name: name.trim() });
    } catch (error) {
      onAddError(error);
    }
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

  const busy = add.isPending || update.isPending || review.isPending;
  const ready = !!current?.reachable && !needsSignIn;
  const signsIn = needsSignIn && auth === "oauth";
  const label = `${formId}-who`;

  return (
    <ToolPage places={[{ label: "Add a custom plugin" }]}>
      <PageBody>
        <PageTitle>Add a custom plugin</PageTitle>
        <p className="mt-1.5 text-sm text-muted-foreground">Connect any MCP server your team uses. Agents get its tools, with rules like every other plugin’s.</p>
        <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Segmented
            label="Where it runs"
            value={where}
            onChange={setWhere}
            items={[
              { value: "web", label: "On the web", icon: Globe02Icon },
              { value: "local", label: "On this computer", icon: ComputerIcon, disabled: !desktop },
            ]}
          />
          <span className="text-xs text-muted-foreground">
            {where === "local" ? "A command the desktop app starts. Only agents on this computer use it." : desktop ? "Agents in chats, tasks and routines can use it." : "Open the desktop app to add one on this computer."}
          </span>
        </div>

        {where === "local" ? (
          <LocalServerForm className="mt-7" onCancel={() => setWhere("web")} onSaved={() => void navigate(at.plugins())} />
        ) : (
          <form
            className="@container mt-7 flex min-w-0 flex-col gap-6"
            onSubmit={(event) => {
              event.preventDefault();
              if (!current) runCheck();
              else if (ready) void submit();
            }}
          >
            <Labeled label="Server address" htmlFor={`${formId}-url`} error={urlError ?? (current && !current.reachable ? current.message?.trim() || "The server didn’t answer at that address." : null)}>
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
            </Labeled>

            <div className="grid grid-cols-1 gap-x-4 gap-y-6 @lg:grid-cols-2">
              <Labeled label="Name" htmlFor={`${formId}-name`} error={nameError}>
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
              </Labeled>
              <div className="flex min-w-0 flex-col items-start gap-1.5">
                <p className="text-sm font-medium text-foreground">
                  How it signs in{current?.reachable ? <span className="font-normal text-muted-foreground"> · as the server says</span> : null}
                </p>
                <Segmented label="How it signs in" value={auth} onChange={setAuth} items={AUTH.map((item) => ({ ...item, disabled: !!created }))} className="h-8" />
              </div>
            </div>

            {auth === "key" ? (
              <Labeled label="Key" htmlFor={`${formId}-key`} hint="Sent to the server with every call. Check the server again with it to see its tools.">
                <SecretInput id={`${formId}-key`} what="the key" value={key} disabled={!!created} placeholder="Paste the server’s key" onChange={(event) => setKey(event.target.value)} />
              </Labeled>
            ) : null}

            <section aria-labelledby={label} className="flex flex-col gap-2">
              <p id={label} className="text-sm font-medium text-foreground">
                Whose sign-in agents use
              </p>
              <RadioGroup aria-labelledby={label} value={sharing} onValueChange={(value) => setSharing(value as McpSharing)} className="grid grid-cols-1 gap-2.5">
                {SHARING_CHOICES.map((choice) => (
                  <WayCard key={choice.value} {...choice} />
                ))}
              </RadioGroup>
            </section>

            {sharing === "only_me" ? null : (
              <Labeled label="Who can use it" htmlFor={`${formId}-used-by`} error={usedByError ? "Pick a team folder." : null}>
                <UsedByField
                  id={`${formId}-used-by`}
                  value={usedBy}
                  workspaceId={workspace.id}
                  onChange={(next) => {
                    setUsedBy(next);
                    setUsedByError(false);
                  }}
                />
              </Labeled>
            )}

            {signsIn ? (
              <SignInFirst name={shownName} waiting={signIn.waiting} blocked={signIn.blocked} timedOut={signIn.timedOut} error={signIn.error} onReopen={signIn.reopen} onStop={signIn.cancel} />
            ) : needsSignIn && auth === "key" ? (
              <p className="text-sm text-muted-foreground">Paste its key and check the server again to see its tools.</p>
            ) : null}

            {(current?.reachable || signedIn) && tools.length > 0 ? (
              <section aria-label="Tools" className="flex min-w-0 flex-col gap-1">
                <SectionTitle note={signedIn ? signedInLine(signedIn.myConnection, tools.length) : `Found ${toolCount(tools.length)}`}>What agents can do</SectionTitle>
                <ToolGroups
                  tools={tools}
                  picked={picked}
                  // Before it is added the rules go along with it, whatever they are.
                  canReview={signedIn ? (signedIn.canReview ?? signedIn.canManage) : true}
                  busy={busy}
                  onPick={(tool, rule) => setPicked((previous) => ({ ...previous, [tool.name]: rule }))}
                />
              </section>
            ) : current?.reachable && !current.needsSignInForTools && tools.length === 0 ? (
              <p className="text-sm text-muted-foreground">The server answered but lists no tools yet. Add it, and they wait here for a review once it lists some.</p>
            ) : null}

            <footer className="flex flex-wrap items-center justify-end gap-2">
              {asks ? (
                <p className="min-w-0 flex-[1_1_260px] text-xs text-muted-foreground">
                  {workspace.name} allows only approved plugins: an owner or admin approves it first, and you get an Inbox item when they do.
                </p>
              ) : null}
              <Button type="button" size="page" variant="ghost" onClick={cancel}>
                Cancel
              </Button>
              {signsIn ? (
                <>
                  <Button type="button" size="page" variant="outline" loading={busy} disabled={signIn.waiting || signIn.starting} onClick={() => void submit(false)}>
                    Add without seeing its tools
                  </Button>
                  <Button type="button" size="page" loading={signIn.starting} disabled={signIn.waiting} onClick={startSignIn}>
                    {signIn.waiting ? `Waiting for ${shownName}…` : `Sign in to ${shownName}`}
                  </Button>
                </>
              ) : (
                <Button type="submit" size="page" loading={busy} disabled={!ready}>
                  {asks ? `Ask to add ${shownName}` : `Add ${name.trim() || "plugin"}`}
                </Button>
              )}
            </footer>
          </form>
        )}
      </PageBody>
    </ToolPage>
  );
}

/** What a sign-in is for when the server lists its tools only after one, and what happens in the other tab meanwhile. */
export function SignInFirst({
  name,
  waiting,
  blocked,
  timedOut,
  error,
  onReopen,
  onStop,
}: {
  name: string;
  waiting: boolean;
  blocked: boolean;
  timedOut: boolean;
  error: string | null;
  onReopen: () => void;
  onStop: () => void;
}) {
  return (
    <SoftPanel as="h2" title={`${name} shows its tools after you sign in`} className="gap-2 px-5 py-4">
      <p className="text-muted-foreground">Sign in once to see them and set their rules. Without that, they show up when the first person signs in and stay blocked until an owner or admin has looked.</p>
      {waiting ? (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span role="status" className="min-w-0 flex-[1_1_200px]">
            Finish signing in in the other tab.
          </span>
          <Button type="button" variant="ghost" onClick={onStop}>
            Stop waiting
          </Button>
          <Button type="button" variant="outline" onClick={onReopen}>
            {blocked ? "Open the sign-in" : "Open it again"}
          </Button>
        </div>
      ) : null}
      {error ? <FieldError>{error}</FieldError> : null}
      {timedOut ? <p>No sign-in came back. Try again, or add it without seeing its tools.</p> : null}
    </SoftPanel>
  );
}
