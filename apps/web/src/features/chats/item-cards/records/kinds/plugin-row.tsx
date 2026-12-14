import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { accountQuery, pluginsQuery } from "@/features/plugins/api";
import { ProviderTile } from "@/features/plugins/provider-tile";
import type { PluginRuleSummary, Rule } from "@/features/plugins/types";
import { type Source, sourcesQuery } from "@/features/sources/api";
import { formatDay } from "@/features/tasks/format";
import { ONCE, useItems, useOpening } from "../../item-resolve";
import { accountStatus, databaseStatus, shortAgo } from "../record-facts";
import { RecordFacts, RecordPanel } from "../record-panel";
import { RecordDot, RecordRow, RecordRowLocked, RecordRowSkeleton } from "../record-row";
import { isForbidden, type RecordKindProps } from "./common";

/*
 * A plugin's row (Paper "Chat · Record cards library", 01 and 03): a database or an app account,
 * its provider, a status dot, and whether it is connected. Open: the agent's note, what agents may
 * do with it (reads, changes), its tables, who connected it, Open plugin.
 */

/** A rule as the facts say it: "Allowed", "Ask first", "Off". */
export const ruleWord = (rule: Rule) => (rule === "allowed" ? "Allowed" : rule === "ask" ? "Ask first" : "Off");

const ruleTone = (rule: Rule) => (rule === "ask" ? ("warning" as const) : undefined);

/** Reads and changes, from a plugin's rules; nothing when the person can't see its rules. */
function ruleFacts(rules: PluginRuleSummary | null | undefined): Array<{ label: string; value: string; tone?: "warning" }> {
  if (!rules) return [];
  const changes = rules.readOnly ? "Off" : rules.changes ? ruleWord(rules.changes.rule) : null;
  return [
    { label: "Reads", value: ruleWord(rules.reads), tone: ruleTone(rules.reads) },
    ...(changes ? [{ label: "Changes", value: changes, tone: rules.changes && !rules.readOnly ? ruleTone(rules.changes.rule) : undefined }] : []),
  ];
}

export function DatabaseRecord({ sourceId, rowId, note, fallback }: RecordKindProps & { sourceId: string }) {
  const items = useItems();
  const opening = useOpening();
  const sources = useQuery(sourcesQuery(items.workspaceId));
  if (sources.isPending) return <RecordRowSkeleton />;
  const source = sources.data?.find((candidate) => candidate.id === sourceId);
  if (!source) return <>{fallback}</>;
  const go = opening({ kind: "database", source });
  const status = databaseStatus(source.status);
  return (
    <RecordRow
      id={rowId}
      kind="plugin"
      href={go.href}
      onGo={go.onOpen}
      icon={<ProviderTile provider={source.kind} connectedDatabase size={14} />}
      title={source.name}
      suffix="Postgres"
      lane={<RecordDot tone={status.dot} />}
      trailing={status.trailing}
      tooltip={[source.name, "Postgres database", status.trailing.text].join(" · ")}
    >
      <DatabasePanel source={source} note={note} go={go} />
    </RecordRow>
  );
}

function DatabasePanel({ source, note, go }: { source: Source; note?: ReactNode; go: { href: string; onOpen: () => void } }) {
  const items = useItems();
  // Its rules' summary, as Plugins lists it.
  const plugins = useQuery({ ...pluginsQuery(items.workspaceId), ...ONCE });
  const plugin = plugins.data?.find((candidate) => candidate.kind === "database" && candidate.id === source.id);
  const checked = shortAgo(source.checkedAt, items.now);
  return (
    <RecordPanel note={note} primary={{ label: "Open plugin", ...go }} meta={checked ? `Checked ${checked}` : null}>
      <RecordFacts
        facts={[
          ...ruleFacts(plugin?.rules),
          { label: "Tables", value: source.tables.toLocaleString("en-US") },
          ...(source.createdBy ? [{ label: "Connected by", value: source.createdBy.name }] : []),
        ]}
      />
    </RecordPanel>
  );
}

export function AccountRecord({ accountId, rowId, note, fallback }: RecordKindProps & { accountId: string }) {
  const items = useItems();
  const opening = useOpening();
  const account = useQuery({ ...accountQuery(accountId), ...ONCE });
  if (account.isPending) return <RecordRowSkeleton />;
  if (!account.data) return isForbidden(account.error) ? <RecordRowLocked /> : <>{fallback}</>;
  const data = account.data;
  const go = opening({ kind: "account", account: { id: data.id, handle: data.handle } });
  const status = accountStatus(data.status);
  const name = data.handle || data.name;
  const connected = formatDay(data.connectedAt, items.now);
  return (
    <RecordRow
      id={rowId}
      kind="plugin"
      href={go.href}
      onGo={go.onOpen}
      icon={<ProviderTile provider={data.provider} name={data.providerName} size={14} />}
      title={name}
      suffix={data.providerName}
      lane={<RecordDot tone={status.dot} />}
      trailing={status.trailing}
      tooltip={[name, data.providerName, status.trailing.text].join(" · ")}
    >
      <RecordPanel note={note} primary={{ label: "Open plugin", ...go }} meta={connected ? `Connected ${connected}` : null}>
        <RecordFacts facts={[...ruleFacts(data.rules), ...(data.createdBy ? [{ label: "Connected by", value: data.createdBy.name }] : [])]} />
      </RecordPanel>
    </RecordRow>
  );
}
