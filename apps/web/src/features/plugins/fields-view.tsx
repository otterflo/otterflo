import { FactList } from "@otterflo/ui/components/fact-list";
import { useOnCardPage } from "@/features/chats/waiting-card";
import type { CallPreview } from "./card-calls";
import type { PluginApproval } from "./types";

type Fields = Extract<CallPreview, { kind: "fields" }>;

/** What costs money, by the names apps give it. */
const MONEY = /(?:^|[._\s-])(?:amount|price|total|currency|cost|budget|bid|refund)(?:$|[._\s-])|(?:Amount|Price|Total|Currency|Cost|Budget|Bid|Refund)(?![a-z])/;

/**
 * What a yes does that nobody gets back, in a sentence: it deletes something, or moves money. The
 * names and values say what, and how much.
 */
export function hardWords({ ability, account }: Pick<PluginApproval, "ability" | "account">): string | null {
  if (ability.id === "delete") return `This deletes something in ${account.name}.`;
  if (ability.id === "refund") return `This pays money back from ${account.name}.`;
  if (ability.id === "spend") return `This changes what ${account.name} spends.`;
  return null;
}

/** What it costs first, then the rest in the call's own order. */
export function moneyFirst<Row extends { label: string }>(rows: readonly Row[]): Row[] {
  return [...rows.filter((row) => MONEY.test(row.label)), ...rows.filter((row) => !MONEY.test(row.label))];
}

/** Any other change in an app: every name and value of its call, whole. */
export function FieldsView({ plugin, preview }: { plugin: PluginApproval; preview: Fields }) {
  const page = useOnCardPage();
  const money = plugin.ability.id === "refund" || plugin.ability.id === "spend";
  const rows = money ? moneyFirst(preview.rows) : preview.rows;
  if (!rows.length) return <p className="text-sm text-muted-foreground">It has no values of its own.</p>;
  return <FactList className={page ? undefined : "text-xs"} rows={rows.map(({ label, value }) => ({ label, value: value === "" ? <span className="text-muted-foreground">Empty</span> : <span className="whitespace-pre-wrap">{value}</span> }))} />;
}
