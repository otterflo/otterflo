import { useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { useKbdPlatform } from "@otterflo/ui/components/kbd";
import { PageBody, ThingHead } from "@otterflo/ui/components/page-body";
import { HeaderButton } from "@otterflo/ui/components/page-header";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { toast } from "@otterflo/ui/components/sonner";
import { AiChat02Icon, HugeiconsIcon, Unlink03Icon } from "@otterflo/ui/lib/icons";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { readChangesNow } from "@/features/code/use-changes";
import { githubStatusQuery, isUnavailable, useDisconnectGithub, useMounts } from "@/features/github/api";
import { ExternalMark } from "@/features/github/github-bits";
import { GithubSection, installationUrl } from "@/features/github/plugins-github";
import type { GithubInstallation } from "@/features/github/types";
import { toolRulesQuery, useSetToolRules } from "@/features/settings/api";
import { LoadingRows } from "@/features/tools/loading-rows";
import { NEW_CHAT_KEY, PageKey, useInNewChat } from "@/features/tools/new-chat-key";
import { ToolPage } from "@/features/tools/tool-page";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { useView } from "@/lib/theme/view";
import { dayTitle } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { RefreshMenuItem } from "@/shell/refresh-menu-item";
import { GITHUB_CHANGE_TOOLS, GITHUB_READ_TOOLS, sectionChanges, toolItems, toolRuleOf, type RuleChange } from "./abilities";
import { useAccountHistory } from "./account-history";
import { pluginKeys, pluginsQuery } from "./api";
import { connectedBy } from "./connected";
import { Fold, Notice } from "./discover/page-bits";
import { LatelySection } from "./lately-section";
import { ProviderTile } from "./provider-tile";
import { RuleGroup, SectionWord } from "./rules-card";
import { RoutineStarts, useRoutineIdeas } from "./start-routines";
import { startersFor } from "./starters";
import type { Plugin } from "./types";

/** GitHub's events that a routine can start on. */
const GITHUB_TRIGGERS = [
  { event: "pull_request.comment", label: "A comment on a task’s pull request", hint: "On its conversation, not from a bot" },
  { event: "check.failed", label: "A check fails", hint: "On the pull request’s newest commit" },
];

const HOW_IT_WORKS = ["Every change gets its own branch.", "You review at the pull request.", "Pull requests link to their task.", "Access follows the folder: who can open it can use the repo."];

const tile = (size: number) => <ProviderTile provider="github" name="GitHub" size={size} />;

/**
 * GitHub: its repos, what agents may do with them and what they did lately. Until its app is installed, what
 * that would allow and the button for it. GitHub's own page comes back here with `?github=`.
 */
export function GithubPluginPage() {
  const { workspace } = useActiveWorkspace();
  const plugins = useQuery(pluginsQuery(workspace.id));
  const github = plugins.data?.find((plugin) => plugin.kind === "github");
  const status = useQuery(githubStatusQuery(workspace.id));
  // The list of plugins is a moment behind when the app was just disconnected.
  const isInstalled = status.data ? Boolean(status.data.installation) : !isUnavailable(status.error);
  if (github && isInstalled) return <Connected key={github.id} github={github} />;
  return (
    <ToolPage places={[{ icon: tile(16), label: "GitHub" }]}>
      <PageBody>{plugins.isPending ? <LoadingRows label="Loading GitHub" /> : <GithubSection />}</PageBody>
    </ToolPage>
  );
}

function Connected({ github }: { github: Plugin }) {
  const { workspace, me } = useActiveWorkspace();
  const detailed = useView() === "detailed";
  const now = useNow(60_000);
  const status = useQuery(githubStatusQuery(workspace.id));
  const installation = status.data?.installation ?? null;
  const { state } = useAccountHistory(github);
  const ideas = useRoutineIdeas({ starters: startersFor({ kind: "github" }), teamIds: null });
  const by = connectedBy(github.createdBy, me.user.id);
  const day = dayTitle(github.createdAt, now);
  const suspended = github.status === "suspended" || Boolean(installation?.suspended);
  return (
    <ToolPage places={[{ icon: tile(16), label: github.name }]} actions={<GithubMenu github={github} usable={github.status === "connected"} />}>
      <PageBody>
        <ThingHead picture={tile(56)} name={github.name} action={installation && !suspended ? <ManageLink installation={installation} /> : null}>
          <span>GitHub</span>
          {by ? <span>{detailed ? `${by} ${day === "Today" ? "today" : `on ${day}`}` : by}</span> : null}
        </ThingHead>
        {suspended ? (
          <Notice broken action={installation ? <ManageLink installation={installation} /> : null}>
            Suspended on GitHub, so agents can’t use it. Someone who manages the app there can turn it on again.
          </Notice>
        ) : null}
        <div className="mt-6 flex min-w-0 flex-col gap-6">
          <GithubSection />
          <GithubRules />
          <LatelySection pluginId={github.id} empty="No agent has pushed to GitHub yet." onHistory={() => state.show()} />
          <div className="flex min-w-0 flex-col">
            <Fold label="Starts routines on">
              <RoutineStarts events={GITHUB_TRIGGERS} ideas={ideas} />
            </Fold>
            <Fold label="How agents work on a repo">
              <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
                {HOW_IT_WORKS.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </Fold>
          </div>
        </div>
      </PageBody>
    </ToolPage>
  );
}

function ManageLink({ installation }: { installation: GithubInstallation }) {
  return (
    <a href={installationUrl(installation)} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline" })}>
      Manage on GitHub
      <ExternalMark />
    </a>
  );
}

/** How many tools of each kind show before "See all". */
const FIRST = 3;

/** The workspace's rules for what agents do on GitHub: the same for every repo and every agent. */
function GithubRules() {
  const { workspace } = useActiveWorkspace();
  const title = useId();
  const rules = useQuery(toolRulesQuery(workspace.id));
  const save = useSetToolRules(workspace.id);
  const [all, setAll] = useState(false);
  const readOnly = workspace.role === "member";
  const change = (changes: readonly RuleChange[]) => {
    if (!changes.length) return;
    save.mutate(
      changes.map(({ id, rule }) => ({ tool: id, rule: toolRuleOf(rule) })),
      { onError: (error) => toast.error("Couldn’t change the rule", { description: failureText(error, "Try again in a moment.") }) },
    );
  };
  const parts = [
    { title: "Reads", items: toolItems(GITHUB_READ_TOOLS, rules.data) },
    { title: "Changes", items: toolItems(GITHUB_CHANGE_TOOLS, rules.data) },
  ].filter((part) => part.items.length > 0);
  return (
    <section aria-labelledby={title} className="flex min-w-0 flex-col">
      <SectionTitle
        id={title}
        action={
          parts.some((part) => part.items.length > FIRST) ? (
            <SectionWord aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Show less" : "See all"}
            </SectionWord>
          ) : null
        }
      >
        What agents can do
      </SectionTitle>
      {rules.isPending ? (
        <LoadingRows label="Loading the rules" />
      ) : rules.isError && !rules.data ? (
        <p className="flex min-h-11 flex-wrap items-center gap-2.5 text-sm text-muted-foreground">
          The rules didn’t load.
          <Button variant="outline" size="sm" onClick={() => void rules.refetch()}>
            Try again
          </Button>
        </p>
      ) : (
        <div className="flex min-w-0 flex-col gap-3">
          {parts.map((part) => (
            <RuleGroup
              key={part.title}
              title={part.title}
              total={part.items.length}
              rows={(all ? part.items : part.items.slice(0, FIRST)).map(({ id, label, rule, takes }) => ({ id, label, rule, takes }))}
              readOnly={readOnly}
              onPick={(id, rule) => change([{ id, rule }])}
              // Over a part of them it would set more than it shows.
              onPickAll={all || part.items.length <= FIRST ? (rule) => change(sectionChanges(part.items, rule)) : undefined}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function GithubMenu({ github, usable }: { github: Plugin; usable: boolean }) {
  const { workspace } = useActiveWorkspace();
  const platform = useKbdPlatform();
  const inNewChat = useInNewChat(`Use GitHub (${github.name}) to `);
  const [leaving, setLeaving] = useState(false);
  return (
    <>
      {usable ? <PageKey keys={NEW_CHAT_KEY} onPress={inNewChat} /> : null}
      <DropdownMenu>
        <DropdownMenuTrigger render={<HeaderButton label="More" />} />
        <DropdownMenuContent align="end" className="min-w-56">
          {usable ? (
            <DropdownMenuItem onClick={inNewChat}>
              <HugeiconsIcon icon={AiChat02Icon} strokeWidth={1.5} aria-hidden />
              Use in a new chat
              <DropdownMenuShortcut>{formatShortcut(NEW_CHAT_KEY, platform)}</DropdownMenuShortcut>
            </DropdownMenuItem>
          ) : null}
          <RefreshMenuItem />
          {workspace.role === "member" ? null : (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setLeaving(true)}>
                <HugeiconsIcon icon={Unlink03Icon} strokeWidth={1.5} aria-hidden />
                Disconnect
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <DisconnectDialog name={github.name} open={leaving} onClose={() => setLeaving(false)} />
    </>
  );
}

/** What disconnecting does, with its repos left in Files or taken out. */
export function leavingText(repos: number, takeOut: boolean): string {
  if (repos === 0) return "Agents can’t use GitHub until the app is installed again.";
  if (takeOut) return "Agents stop using its repos now. Their folders leave Files, chats and tasks lose their links to the branches, and what isn’t on GitHub yet is lost. The code and the pull requests stay on GitHub.";
  return "Agents stop using its repos now. The repos stay in Files, and work again once the app is installed again.";
}

function DisconnectDialog({ name, open, onClose }: { name: string; open: boolean; onClose: () => void }) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const disconnect = useDisconnectGithub(workspace.id);
  const repos = useMounts(workspace.id).data?.length ?? 0;
  const [ticked, setTicked] = useState(false);
  const takeOut = ticked && repos > 0;
  const close = () => {
    setTicked(false);
    onClose();
  };
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && close()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Disconnect {name}?</AlertDialogTitle>
          <AlertDialogDescription>{leavingText(repos, takeOut)}</AlertDialogDescription>
        </AlertDialogHeader>
        {repos > 0 ? (
          <label className="flex items-center gap-2">
            <Checkbox checked={ticked} onCheckedChange={(checked) => setTicked(checked === true)} />
            <span className="text-sm">{repos === 1 ? "Also take its repo out of Files" : `Also take its ${repos} repos out of Files`}</span>
          </label>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button
            variant="destructive"
            shortcut="mod+backspace"
            loading={disconnect.isPending}
            onClick={() =>
              disconnect.mutate({ takeOut }, {
                onSuccess: () => {
                  close();
                  void queryClient.invalidateQueries({ queryKey: pluginKeys.list(workspace.id) });
                  if (takeOut) readChangesNow(queryClient, workspace.id);
                  toast.success("GitHub is disconnected", repos > 0 ? { description: takeOut ? "Its repos are out of Files." : "Its repos stay in Files." } : undefined);
                },
                onError: (error) => toast.error("Couldn’t disconnect it", { description: failureText(error, "Try again in a moment.") }),
              })
            }
          >
            Disconnect
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
