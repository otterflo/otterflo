import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useState, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { RadioGroup, RadioGroupItem } from "@otterflo/ui/components/radio-group";
import { toast } from "@otterflo/ui/components/sonner";
import { AgentSparkleIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { InlineTextField } from "@/features/settings/settings-page";
import { useDeleteSource, useTestSource, useUpdateSource, type NewColumnsPolicy, type Source, type SourceCheck } from "./api";
import { checkRows, checksSummary, connectionInput, formatConnection, parseConnectionString } from "./connect";
import { ConnectionField, FolderPicker } from "./connection-form";
import { CheckList } from "./source-bits";
import { queryErrorText, savedCheck } from "./errors";
import { runnerCheckRows } from "./runner-source";
import { ServedByRunner } from "./runner-source-bits";

/**
 * Access (W38's third tab), for owners and admins: where the database is and how it connects,
 * its checks, the team folder it is mounted in, and removing it. A settings column, 896 wide.
 */
export function AccessTab({ source }: { source: Source }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const teams = useQuery(teamsQuery(workspace.id));
  const update = useUpdateSource(workspace.id);
  const test = useTestSource(workspace.id);
  const remove = useDeleteSource(workspace.id);
  const saved = source.connection ? formatConnection(source.connection) : "";
  const [text, setText] = useState(saved);
  const [schemas, setSchemas] = useState(source.schemas.join(", "));
  const [problem, setProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [lastCheck, setLastCheck] = useState<SourceCheck | null>(null);
  const sortedTeams = useMemo(() => [...(teams.data ?? [])].sort((a, b) => Number(b.isGeneral) - Number(a.isGeneral)), [teams.data]);

  const schemaList = schemas
    .split(",")
    .map((schema) => schema.trim())
    .filter(Boolean);
  const changed = text !== saved || schemaList.join(",") !== source.schemas.join(",");
  const check = lastCheck && lastCheck.status !== "untested" && source.status !== "untested" ? lastCheck : savedCheck(source);
  // A runner's source: its login and address are in the runner's sources file, not here (W104).
  const rows = source.runner
    ? runnerCheckRows(check, {
        runnerName: source.runner.name,
        sourceId: source.id,
        user: "Its login",
        schemas: source.schemas,
        enforcement: source.enforcement,
        running: test.isPending,
      })
    : checkRows(check, { user: source.connection?.user ?? "the login", schemas: source.schemas, enforcement: source.enforcement, running: test.isPending });

  async function saveConnection() {
    if (source.runner) {
      // Only the schemas are Otterflo's to change: the rest is in the runner's sources file.
      if (schemaList.length === 0 || schemaList.length > 10) {
        setProblem("List one to ten schemas, separated by commas.");
        return;
      }
      setProblem(null);
      try {
        await update.mutateAsync({ sourceId: source.id, schemas: schemaList });
        setLastCheck(null);
        toast.success("Saved. Check the connection before anyone queries it.");
      } catch (error) {
        setProblem(queryErrorText(error));
      }
      return;
    }
    const parsed = parseConnectionString(text);
    if ("problem" in parsed) {
      setProblem(parsed.problem);
      return;
    }
    if (schemaList.length === 0 || schemaList.length > 10) {
      setProblem("List one to ten schemas, separated by commas.");
      return;
    }
    setProblem(null);
    try {
      const next = await update.mutateAsync({ sourceId: source.id, connection: connectionInput(parsed), schemas: schemaList });
      setText(next.connection ? formatConnection(next.connection) : text);
      setLastCheck(null);
      toast.success("Saved. Check the connection before anyone queries it.");
    } catch (error) {
      setProblem(queryErrorText(error));
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-6 pt-6 pb-16">
      <div className="flex w-full max-w-[896px] min-w-0 flex-col gap-8">
        <Section
          title="Connection"
          aside={source.runner ? `Its settings live in ${source.runner.name}’s sources file` : "Changing it stops queries until the next check passes"}
        >
          {source.runner ? (
            <ServedByRunner source={source} />
          ) : (
            <ConnectionField id="access-connection" value={text} onChange={setText} invalid={Boolean(problem)} />
          )}
          <div className="flex items-center gap-2">
            <label htmlFor="access-schemas" className="w-25 shrink-0 text-xs text-muted-foreground">
              Schemas
            </label>
            <div className="w-65 shrink-0">
              <Input id="access-schemas" value={schemas} spellCheck={false} onChange={(event) => setSchemas(event.target.value)} placeholder="public" />
            </div>
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {source.enforcement === "database" ? "One schema under database roles: the views are made from it." : "In search order."}
            </span>
            <Button variant="outline" size="sm" disabled={!changed} loading={update.isPending} shortcut="mod+s" onClick={() => void saveConnection()}>
              Save
            </Button>
          </div>
          {problem ? <FieldError>{problem}</FieldError> : null}
        </Section>

        <Section
          title="Checks"
          aside={checksSummary(rows)}
          action={
            <Button
              variant="ghost"
              size="sm"
              shortcut="mod+r"
              loading={test.isPending}
              onClick={() =>
                test.mutate(source.id, {
                  onSuccess: ({ check: result }) => setLastCheck(result),
                  onError: (error) => toast.error(queryErrorText(error)),
                })
              }
            >
              Check again
            </Button>
          }
        >
          <CheckList rows={rows} />
        </Section>

        <Section title="Team folder" aside="Who can read the folder can query it, as their audience">
          <FolderPicker
            label="Team folder"
            teams={sortedTeams}
            value={source.teamId}
            onChange={(teamId) =>
              update.mutate(
                { sourceId: source.id, teamId },
                {
                  onSuccess: (next) => toast.success(`Moved to ${next.folder.name}`),
                  onError: (error) => toast.error(queryErrorText(error)),
                },
              )
            }
          />
        </Section>

        <Section title="New columns" aside="Columns that appear when the database changes. Owners and admins get an Inbox item either way">
          <NewColumnsChoice source={source} />
        </Section>

        <Section title="Name in the tree">
          <div className="w-[300px]">
            <InlineTextField
              id="access-name"
              label="Name in the tree"
              value={source.name}
              maxLength={80}
              validate={(next) => (next ? null : "Name it, as it shows in the tree.")}
              onSave={(next) => update.mutateAsync({ sourceId: source.id, name: next })}
            />
          </div>
        </Section>

        <Section title="Agents">
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <span className="flex size-[18px] shrink-0 items-center justify-center rounded-[5px] bg-agent text-primary-foreground">
              <HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={2} className="size-3" />
            </span>
            <span>
              Agents query as the person they work for, with the same masks. Their queries run without asking, and the rows go to the agent's model
              provider.{" "}
              <Link {...at.settings("agent-rules")} className="text-link outline-none hover:underline focus-visible:underline">
                Agent rules
              </Link>{" "}
              can set Query data sources to Ask or Off.
            </span>
          </p>
        </Section>

        <Section title="Remove">
          <div className="flex items-center gap-3 rounded-xl border border-border px-3.5 py-2.5">
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">
              Removes {source.name} from {source.folder.name}, with its audiences and rules. The database itself is not touched.
            </p>
            <Button variant="destructive" size="sm" onClick={() => setConfirming(true)}>
              Remove database
            </Button>
          </div>
        </Section>
      </div>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {source.name}?</AlertDialogTitle>
            <AlertDialogDescription>People and agents stop seeing it at once. Its audiences and column rules are deleted.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={() =>
                remove.mutate(source.id, {
                  onSuccess: () => {
                    setConfirming(false);
                    toast.success(`Removed ${source.name}`);
                    void navigate(at.plugins());
                  },
                  onError: (error) => toast.error(queryErrorText(error)),
                })
              }
            >
              Remove
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

const NEW_COLUMNS: ReadonlyArray<{ value: NewColumnsPolicy; label: string; detail: string }> = [
  {
    value: "recommended",
    label: "Follow the recommended rules",
    detail: "Secrets are hidden from everyone, personal data is masked for your audiences and hidden from everyone else, and the rest is visible.",
  },
  { value: "hidden", label: "Hidden until reviewed", detail: "Nobody sees a new column until you set it." },
];

/** What columns found later get (contracts/data-sources.md, "New columns"). Rules already set never change. */
function NewColumnsChoice({ source }: { source: Source }) {
  const { workspace } = useActiveWorkspace();
  const update = useUpdateSource(workspace.id);
  const value = source.newColumns ?? "hidden";
  return (
    <RadioGroup
      aria-label="New columns"
      value={value}
      disabled={update.isPending}
      onValueChange={(next) =>
        update.mutate(
          { sourceId: source.id, newColumns: next as NewColumnsPolicy },
          {
            onSuccess: () => toast.success(next === "recommended" ? "New columns follow the recommended rules" : "New columns stay hidden until reviewed"),
            onError: (error) => toast.error(queryErrorText(error)),
          },
        )
      }
      className="gap-0 overflow-hidden rounded-xl border border-border"
    >
      {NEW_COLUMNS.map((option) => (
        <label key={option.value} className="flex cursor-default items-start gap-2.5 border-b border-border px-3.5 py-2.5 last:border-b-0 has-[:focus-visible]:bg-accent">
          <RadioGroupItem value={option.value} className="mt-0.5" />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-sm font-medium">{option.label}</span>
            <span className="text-xs text-muted-foreground">{option.detail}</span>
          </span>
        </label>
      ))}
    </RadioGroup>
  );
}

function Section({ title, aside, action, children }: { title: string; aside?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-2">
      <div className="flex min-h-6 items-center gap-2 pl-1">
        <h2 className="text-sm font-semibold">{title}</h2>
        {aside ? <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{aside}</span> : <span className="flex-1" />}
        {action}
      </div>
      {children}
    </section>
  );
}
