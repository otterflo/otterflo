import { useMemo, useState } from "react";
import { cardPages, shownWhole, type CallPreview } from "./card-calls";
import { editedInputs, editLabel, editReach, goingOut, hasEdits, stillIn, withoutAddress, withText, type CallEdits, type CallTexts, type CardEdits, type GoingOut } from "./format";
import type { PluginApproval } from "./types";

/*
 * A write card while a person reads it: which of its calls is open, what they changed, and who they
 * took out. What it shows and what it sends come from the same calls and the same changes, so nothing
 * goes out that isn't on it. Changes stay in the card until a yes sends them.
 */

/** One call as the card shows it. */
export interface WriteCall {
  /** Whom or where it goes ("riley@acme.example", "#support"), else its number. */
  label: string;
  /** As it goes out, the changes in it. */
  shows: CallPreview;
  /** As the agent wrote it, with everyone it named. */
  wrote: CallPreview;
  /** "out": nobody is left under To, so it doesn't go out. */
  change: "edited" | "out" | null;
  /** Everyone taken out of it, as the call names them. */
  out: readonly string[];
  /** Takes out one address, or all of its call. None where something has to stay, or nothing can be changed. */
  takeOut: (address?: string) => (() => void) | undefined;
  putBack: (address?: string) => void;
}

export interface WriteCard {
  calls: readonly WriteCall[];
  /** The same email to each of several people: one text for all of them. */
  same: boolean;
  /** The open call. */
  at: number;
  onOpen: (at: number) => void;
  /** All of it came: it can be read whole, and go out. */
  whole: boolean;
  /** What goes out: how many calls, and to whom. */
  left: GoingOut;
  /** "Edit the draft"; null when nothing in it can be changed here. */
  edit: string | null;
  editing: boolean;
  onEditing: (editing: boolean) => void;
  /** Something in it differs from what the agent wrote. */
  edited: boolean;
  /** The fields' words, while they are changed. */
  texts: (at: number) => CallTexts;
  onText: (at: number, texts: CallTexts) => void;
  /** In a batch, which of its calls a change goes into. */
  reach: string | null;
  /** Back to what the agent wrote, to everyone it named. */
  undo: () => void;
  /** What to send along with a yes: the calls as they are here, none where nothing was changed. */
  inputs: () => Array<Record<string, unknown> | null> | undefined;
}

/** A call's preview with the person's changes in it, as `editedInputs` puts them in the call. */
export function withEdits(preview: CallPreview, edits: CallEdits): CallPreview {
  if (preview.kind === "fields") return preview;
  if (preview.kind !== "email") return edits.text === undefined ? preview : { ...preview, text: edits.text };
  const stays = stillIn(edits);
  return {
    ...preview,
    to: preview.to.filter(stays),
    cc: preview.cc.filter(stays),
    bcc: preview.bcc.filter(stays),
    subject: edits.subject ?? preview.subject,
    // The text of an email with an HTML version isn't changed: most people wouldn't read it.
    body: preview.htmlPart ? preview.body : (edits.body ?? preview.body),
  };
}

/** Each address once, in capitals or not: that is who the buttons count. */
export const onceEach = (addresses: readonly string[]): string[] => {
  const seen = new Map<string, string>();
  for (const address of addresses) if (!seen.has(address.toLowerCase())) seen.set(address.toLowerCase(), address);
  return [...seen.values()];
};

/** Every call of a card, whole. The same email to several people, one each, is a call for each of them here. */
export function callsOf(plugin: PluginApproval): { calls: Array<{ label: string; preview: CallPreview }>; same: boolean } {
  const pages = cardPages(plugin);
  const [first] = pages;
  const same = pages.length === 1 && first!.calls.length > 1 && first!.preview.kind === "email" && shownWhole(plugin);
  if (!same) return { calls: pages, same: false };
  const { preview } = first!;
  return { calls: (preview.kind === "email" ? preview.to : []).map((address) => ({ label: address, preview: { ...preview, to: [address] } as CallPreview })), same: true };
}

export function useWriteCard(plugin: PluginApproval): WriteCard {
  // Read once, not on every key typed: a call holds its files too.
  const { calls, same } = useMemo(() => callsOf(plugin), [plugin]);
  const [edits, setEdits] = useState<CardEdits>([]);
  const [editing, setEditing] = useState(false);
  const [open, onOpen] = useState(0);
  const sent = editedInputs(plugin, edits);
  const changeable = plugin.editable && shownWhole(plugin);
  const left = goingOut(plugin, edits);

  const without = (n: number, addresses: readonly string[]): CardEdits => addresses.reduce((all, address) => withoutAddress(plugin, all, [n], address), edits);
  const back = (n: number, address: string | undefined): CardEdits =>
    (plugin.inputs ?? []).map((_, at) => {
      const { removed = [], ...texts } = edits[at] ?? {};
      if (at !== n) return edits[at] ?? {};
      const still = address === undefined ? [] : removed.filter((one) => one.toLowerCase() !== address.toLowerCase());
      return still.length ? { ...texts, removed: still } : texts;
    });

  return {
    calls: calls.map(({ label, preview }, n): WriteCall => {
      const out = onceEach(edits[n]?.removed ?? []);
      const gone = changeable && sent[n] === null;
      return {
        label,
        // One that doesn't go out shows what it was.
        shows: withEdits(preview, gone ? { ...edits[n], removed: [] } : (edits[n] ?? {})),
        wrote: preview,
        change: gone ? "out" : changeable && sent[n] !== plugin.inputs?.[n] ? "edited" : null,
        out,
        takeOut: (address) => {
          if (!changeable || preview.kind !== "email") return undefined;
          // Something has to go out, so the last one stays.
          const next = without(n, address === undefined ? preview.to : [address]);
          return goingOut(plugin, next).calls ? () => setEdits(next) : undefined;
        },
        putBack: (address) => setEdits(back(n, address)),
      };
    }),
    same,
    at: Math.min(open, calls.length - 1),
    onOpen,
    whole: shownWhole(plugin),
    left,
    edit: editLabel(plugin),
    editing,
    onEditing: setEditing,
    edited: hasEdits(plugin, edits),
    texts: (n) => edits[n] ?? {},
    onText: (n, texts) => setEdits((previous) => withText(plugin, previous, n, texts)),
    reach: editReach(plugin, left.calls),
    undo: () => {
      setEdits([]);
      setEditing(false);
    },
    inputs: () => (hasEdits(plugin, edits) ? sent : undefined),
  };
}
