import { listWords } from "@/features/home/words";
import type { Approval } from "@/features/chats/run-types";
import type { PluginApproval } from "@/features/plugins/types";

/*
 * An agent that changes what it wants to send makes a new card, and the old one is over
 * (contracts/plugins.md, "Changing a card that waits"). A person who has the old one open gets the new
 * one in its place, with what changed in it. It wasn't picked, so it is answered only once there was
 * time to read it (./open-item.ts).
 */

/** The card that took this one's place, while the person had it open. Null: none did, or they opened it when it was over. */
export function followed(card: Approval | null, waited: boolean): string | null {
  return (waited && card?.status === "canceled" && card.plugin?.replacedBy) || null;
}

const NAMES: ReadonlyArray<[label: string, fields: readonly string[]]> = [
  ["who gets it", ["to", "cc", "bcc"]],
  ["the subject", ["subject"]],
  ["the text", ["body", "text"]],
  ["the files", ["attachments", "media"]],
  ["who can see it", ["visibility"]],
  ["who it goes out as", ["as"]],
];

/** "Changed just now: who gets it and the text". What a batch or an HTML email changed isn't named, since this can't tell all of it. */
export function changedWords(before: PluginApproval, after: PluginApproval): string {
  const [old, now] = [before.preview, after.preview] as unknown as [Record<string, unknown>, Record<string, unknown>];
  const whole = [before, after].every(({ items, preview }) => items <= 1 && !(preview.kind === "email" && preview.html)) && before.preview.kind === after.preview.kind;
  const differs = (field: string) => JSON.stringify(old[field] ?? null) !== JSON.stringify(now[field] ?? null);
  const names = whole ? NAMES.filter(([, fields]) => fields.some(differs)).map(([label]) => label) : [];
  if (whole && before.account.id !== after.account.id) names.push("the account");
  return names.length ? `Changed just now: ${listWords(names, NAMES.length + 1)}` : "Changed just now";
}

const plain = (text: string) => text.replace(/\s+/g, " ").trim();

function strings(value: unknown, into: string[]): string[] {
  if (typeof value === "string") into.push(plain(value));
  else if (value && typeof value === "object") for (const each of Object.values(value)) strings(each, into);
  return into;
}

/** Whether a part of the new card said the same in the old one. */
export function sameAsBefore(before: PluginApproval): (words: string) => boolean {
  const said = strings([before.preview, before.inputs ?? null], []);
  return (words) => said.some((text) => text.includes(plain(words)));
}
