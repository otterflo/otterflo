import { pluginEventsOf, type RoutineMessageParts } from "./messages";
import { addressOf, nounOf } from "./plugin-triggers";

/*
 * What a routine's line in its chat says: "Ran at 8:38 AM", and what started it when that wasn't its
 * schedule. It is read from the data its run was given (./messages.ts). Plain functions.
 */

/** The data a run got with its instruction, as an object; empty when there is none that can be read. */
function dataOf(data: string): Record<string, unknown> {
  const block = /----- BEGIN DATA ([0-9a-f]+) -----\n([\s\S]*?)\n----- END DATA \1 -----/.exec(data);
  try {
    const said: unknown = JSON.parse(block?.[2] ?? "{}");
    return said && typeof said === "object" ? (said as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const withArticle = (noun: string) => `${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun.toLowerCase()}`;

/** What started the run, to follow "started by". Null for its schedule, since the time says that, and when nothing says. */
export function startedBy({ trigger, data }: Pick<RoutineMessageParts, "trigger" | "data">): string | null {
  const said = dataOf(data);
  switch (trigger) {
    case "event":
      return typeof said.total === "number" && said.total > 1 ? `${said.total} changes` : "a change";
    case "webhook":
      return "a webhook";
    case "manual":
      return typeof said.by === "string" && said.by.trim() ? said.by.trim() : null;
    case "github": {
      const number = (said.pullRequest as { number?: unknown } | null | undefined)?.number;
      return `${said.event === "check.failed" ? "a failed check" : "a comment"}${typeof number === "number" ? ` on #${number}` : " on GitHub"}`;
    }
    case "plugin": {
      const plugin = pluginEventsOf(data);
      if (!plugin) return "a plugin";
      const event = plugin.events[0]!;
      const [one, many] = nounOf(event.event);
      if (plugin.total > 1) return `${plugin.total} ${many}`;
      const from = addressOf(event.item?.from ?? null);
      return `${withArticle(one)} ${from ? `from ${from}` : `at ${event.account}`}`;
    }
    default:
      return null;
  }
}

/** "Ran at 8:38 AM, started by 3 changes". `name` in a chat that isn't the routine's own: "Launch watch ran at 8:38 AM". */
export function routineLine(parts: Pick<RoutineMessageParts, "trigger" | "data">, time: string, name: string | null): string {
  const by = startedBy(parts);
  return `${name ? `${name} ran` : "Ran"}${time ? ` at ${time}` : ""}${by ? `, started by ${by}` : ""}`;
}
