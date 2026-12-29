import { toast } from "@otterflo/ui/components/sonner";
import type { Approval } from "@/features/chats/run-types";
import { outWords, type GoingOut } from "@/features/plugins/format";
import type { PluginApproval } from "@/features/plugins/types";
import { isOnItsWay, readApproval } from "./approval-query";

/** What there is to say about a yes: that it went out, or in the server's own words why it didn't. Null while nobody knows. */
export function saysOf(approval: Pick<Approval, "status" | "outcome">, plugin: PluginApproval, sent: GoingOut): { good: boolean; words: string; why?: string } | null {
  const { outcome } = approval;
  if (!outcome || isOnItsWay(approval)) return null;
  if (outcome.state === "sent") return { good: true, words: outWords(plugin, sent) };
  if (outcome.state !== "failed" && outcome.state !== "partly" && outcome.state !== "canceled") return null;
  // Its answer can get lost after an email left. "It didn't go out" would have it sent twice.
  const failed = outcome.unsure
    ? `We can't tell whether ${outcome.state === "partly" ? "all of it" : "it"} went out`
    : outcome.state === "partly"
      ? "Some of it didn't go out"
      : "It didn't go out";
  // The reason starts with the same words, so it isn't said twice.
  const why = outcome.reason?.replace(new RegExp(`^${failed}(?:: |\\.)`), "").trim();
  return { good: false, words: failed, ...(why ? { why: why.replace(/^./, (letter) => letter.toUpperCase()) } : {}) };
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * After a yes to something that goes out: says that it did ("Sent to 4 people"), or that it didn't and
 * why, which stays until it is read. The person may be anywhere in the app by then. A yes isn't "Sent"
 * by itself: only the server knows, so it is asked until it does, for a minute.
 */
export async function sayWhenOut(
  answered: Approval,
  plugin: PluginApproval,
  sent: GoingOut,
  { read = readApproval, every = 1_000, times = 60, say = toast }: { read?: (id: string) => Promise<Approval | null>; every?: number; times?: number; say?: Pick<typeof toast, "success" | "error"> } = {},
): Promise<void> {
  let approval: Approval | null = answered;
  for (let time = 0; ; time++) {
    const says = approval && saysOf(approval, plugin, sent);
    if (says) {
      if (says.good) say.success(says.words);
      else say.error(says.words, { ...(says.why ? { description: says.why } : {}), duration: Number.POSITIVE_INFINITY });
      return;
    }
    // Nothing is on its way any more, or this server doesn't say what became of it.
    if (time >= times || (approval && !isOnItsWay(approval) && approval.outcome === undefined && time > 3)) return;
    await wait(every);
    approval = await read(answered.id).catch(() => approval);
  }
}
