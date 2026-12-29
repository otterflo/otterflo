import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ruleWords } from "@otterflo/ui/lib/rule-words";
import { accountQuery, pluginsQuery } from "@/features/plugins/api";
import { ProviderTile } from "@/features/plugins/provider-tile";
import type { PluginRuleSummary } from "@/features/plugins/types";
import { type Source, sourcesQuery } from "@/features/sources/api";
import { formatDay } from "@/features/tasks/format";
import { ONCE, useItems, useOpening } from "../../item-resolve";
import { accountStatus, changedLabel, databaseStatus } from "../record-facts";
import { RecordFacts, RecordPanel } from "../record-panel";
import { RecordRow, RecordRowLocked, RecordRowSkeleton } from "../record-row";
import { isForbidden, type RecordKindProps } from "./common";

/*
 * A plugin's row: a database or an app account, its provider, and whether it is connected. Open: the
 * agent's note, what agents may do with it (reads, changes), its tables, who connected it, Open plugin.
 */

/** Reads and changes, in the words its own page has for a rule; nothing when the person can't see its rules. */
function ruleFacts(rules: PluginRuleSummary | null | undefined): Array<{ label: string; value: string }> {
  if (!rules) return [];
  const changes = rules.readOnly ? ruleWords("off").label : rules.changes ? ruleWords(rules.changes.rule).label : null;
  return [{ label: "Reads", value: ruleWords(rules.reads).label }, ...(changes ? [{ label: "Changes", value: changes }] : [])];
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
      icon={<ProviderTile provider={source.kind} connectedDatabase size={16} />}
      title={source.name}
      suffix="Postgres"
      trailing={status}
      tooltip={[source.name, "Postgres database", status.text].join(" · ")}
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
  return (
    <RecordPanel note={note} primary={{ label: "Open plugin", ...go }} meta={changedLabel("Checked", source.checkedAt, items.now)}>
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
  const name = data.name || data.handle;
  const connected = formatDay(data.connectedAt, items.now);
  return (
    <RecordRow
      id={rowId}
      kind="plugin"
      href={go.href}
      onGo={go.onOpen}
      icon={<ProviderTile provider={data.provider} name={data.providerName} size={16} />}
      title={name}
      suffix={data.providerName}
      trailing={status}
      tooltip={[name, data.providerName, status.text].join(" · ")}
    >
      <RecordPanel note={note} primary={{ label: "Open plugin", ...go }} meta={connected ? `Connected ${connected}` : null}>
        <RecordFacts facts={[...ruleFacts(data.rules), ...(data.createdBy ? [{ label: "Connected by", value: data.createdBy.name }] : [])]} />
      </RecordPanel>
    </RecordRow>
  );
}
