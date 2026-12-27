import { sizeLabel } from "@/features/chats/uploads";
import { addressesOf, answersOf, getPath, htmlOf, htmlPath } from "./format";
import type { EmailPreview, PluginApproval, PreviewMedia, WritePreview } from "./types";

/*
 * A write card's calls as the card shows them: read from the calls themselves (`plugin.inputs`),
 * every one of a batch and each whole, so what is on the card is what goes out. The API's own
 * preview says which field is which (`paths`); its texts are the first call's, cut to a length, so
 * they show only when the calls didn't come, and then nothing can be sent from the card.
 */

type Input = Record<string, unknown>;

/** A field of the call that the card has no place of its own for. */
export interface CallRow {
  field: string;
  label: string;
  value: string;
}

export type CallPreview = WritePreview & {
  more: CallRow[];
  /** An email's HTML version, which most mail apps show in place of its text. */
  htmlPart?: string;
  /** Who a reply goes to, in words: its call names only the message it answers. */
  toWhom?: string;
  /** What a forward takes along beside its own text. */
  forwards?: string;
};

/** The card holds everything it would send, so it can be read whole and may go out. */
export const shownWhole = (plugin: Pick<PluginApproval, "inputs">): boolean => Boolean(plugin.inputs);

/** A page of the card: the calls it stands for, and what they hold. */
export interface CardPage {
  /** Their places in the batch. */
  calls: number[];
  /** Whom or where it goes ("riley@globex.example", "#support"), else its number. */
  label: string;
  preview: CallPreview;
}

/**
 * What the card shows, page by page: every call on its own, whole, so nothing of a batch goes out
 * that can't be read. The same email to several people, one each, is one page with every address.
 */
export function cardPages(plugin: PluginApproval): CardPage[] {
  const all = Array.from({ length: plugin.items }, (_, n) => n);
  const calls = plugin.inputs;
  if (!calls) return [{ calls: all, label: "", preview: { ...plugin.preview, more: [] } }];
  const previews = calls.map((call) => callPreview(plugin, call));
  const first = previews[0]!;
  if (first.kind === "email" && isSameEmail(plugin, calls)) return [{ calls: all, label: "", preview: { ...first, to: previews.flatMap((one) => (one.kind === "email" ? one.to : [])) } }];
  const names = previews.map(goesTo);
  return previews.map((preview, n) => {
    const name = names[n];
    const again = names.indexOf(name!) !== names.lastIndexOf(name!);
    return { calls: [n], label: !name ? String(n + 1) : again ? `${n + 1}. ${name}` : name, preview };
  });
}

/** Each call is the same email to one other person: nothing differs but who it goes to. */
function isSameEmail(plugin: PluginApproval, calls: Input[]): boolean {
  const path = plugin.preview.paths?.to;
  if (calls.length < 2 || !path) return false;
  const people = calls.map((call) => addressesOf(getPath(call, path)));
  if (people.some((to) => to.length !== 1) || new Set(people.map(([to]) => to!.toLowerCase())).size !== calls.length) return false;
  return new Set(calls.map((call) => JSON.stringify(Object.entries(without(call, path.split("."))).sort(([a], [b]) => (a < b ? -1 : 1))))).size === 1;
}

function goesTo(preview: CallPreview): string | null {
  if (preview.kind === "message") return preview.to || null;
  if (preview.kind !== "email" || !preview.to.length) return null;
  return preview.to.length > 1 ? `${preview.to[0]} +${preview.to.length - 1}` : preview.to[0]!;
}

function callPreview(plugin: PluginApproval, call: Input): CallPreview {
  const { preview } = plugin;
  if (preview.kind === "fields") return { ...preview, rows: Object.entries(call).map(([label, value]) => ({ label, value: fieldText(value) })), more: [] };
  const paths = preview.paths ?? {};
  const at = (field: string) => (paths[field] ? getPath(call, paths[field]) : undefined);
  if (preview.kind === "email") {
    const files = paths.attachments ?? "attachments";
    const attached = getPath(call, files);
    const html = htmlOf(plugin, call);
    const answered = answers(plugin, call);
    return {
      ...preview,
      ...answered.says,
      to: addressesOf(at("to")),
      cc: addressesOf(at("cc")),
      bcc: addressesOf(at("bcc")),
      subject: words(at("subject")),
      // An app that takes HTML alone has it where the text would be.
      body: html && paths.body === htmlPath(plugin) ? "" : words(at("body")),
      ...(html ? { htmlPart: html } : {}),
      attachments: attachmentsOf(attached),
      more: rowsLeft(call, [paths.to, paths.cc, paths.bcc, paths.subject, paths.body, html ? htmlPath(plugin) : undefined, saysMore(attached, FILE_FIELDS, fileName) ? undefined : files, ...answered.fields]),
    };
  }
  if (preview.kind === "post") {
    // The card's chip says who sees a single post ("Text · public"); in a batch each says its own, and so does one with no chip.
    const seenBy = plugin.items === 1 && plugin.notes.length ? paths.visibility : undefined;
    return { ...preview, text: words(at("text")), media: mediaOf(at("media")), more: rowsLeft(call, [paths.text, saysMore(at("media"), MEDIA_FIELDS, mediaName) ? undefined : paths.media, seenBy]) };
  }
  return { ...preview, to: words(at("to")), text: words(at("text")), more: rowsLeft(call, [paths.to, paths.text]) };
}

/**
 * A reply or a forward: what the card says for the fields that don't speak for themselves, and
 * those fields. The message's id means nothing to a person, and whose it is isn't in the call. A
 * reply goes where that message asks (its Reply-To), so the card doesn't promise its writer.
 */
function answers(plugin: PluginApproval, call: Input): { says: Pick<CallPreview, "toWhom" | "forwards">; fields: string[] } {
  const what = answersOf(plugin);
  if (!what) return { says: {}, fields: [] };
  const message = plugin.preview.paths?.thread ?? "id";
  const yesOrNo = (name: RegExp) => Object.keys(call).find((field) => name.test(field) && typeof call[field] === "boolean");
  const flag = yesOrNo(what === "reply" ? /^reply_?(?:to_?)?all$/i : /^include_?attachments$/i);
  const says =
    what === "forward"
      ? { forwards: `The whole message, ${flag && !call[flag] ? "without" : "with"} its attachments` }
      : { toWhom: `${flag && call[flag] ? "Everyone on the message it answers, and" : "Whoever wrote the message it answers, or"} the address it gives for replies` };
  return { says, fields: [...(typeof getPath(call, message) === "string" ? [message] : []), ...(flag ? [flag] : [])] };
}

/** What people will read, letter for letter: an edit starts from it. */
const words = (value: unknown): string => (typeof value === "string" ? value : fieldText(value));

/** What the call still holds once the fields the card shows are taken out, empty ones left out. */
function rowsLeft(call: Input, shown: Array<string | undefined>): CallRow[] {
  const rest = shown.reduce<Input>((left, path) => (path ? without(left, path.split(".")) : left), call);
  return Object.entries(rest)
    .filter(([, value]) => !isEmpty(value))
    .map(([field, value]) => ({ field, label: fieldLabel(field), value: typeof value === "boolean" ? (value ? "Yes" : "No") : fieldText(value) }));
}

function without(input: Input, [head, ...rest]: string[]): Input {
  if (!head || !(head in input)) return input;
  const { [head]: value, ...others } = input;
  if (!rest.length) return others;
  return value && typeof value === "object" && !Array.isArray(value) ? { ...input, [head]: without(value as Input, rest) } : input;
}

const isEmpty = (value: unknown): boolean =>
  value === undefined || value === null || value === "" || (typeof value === "object" && Object.values(value).every(isEmpty));

/** `replyTo` → "Reply to", `unfurl_links` → "Unfurl links". */
function fieldLabel(field: string): string {
  const words = field.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase();
  return words ? words[0]!.toUpperCase() + words.slice(1) : field;
}

const FILE_FIELDS = new Set(["size", "mimeType", "contentType", "type", "contentBase64", "content", "data"]);
const MEDIA_FIELDS = new Set(["url", "path", "alt", "kind", "mimeType", "type"]);

const firstText = (...values: unknown[]): string | undefined => values.find((one): one is string => typeof one === "string" && one.trim() !== "");

/** An item holds something its line on the card wouldn't say, such as a caption, or which file goes out under this name: the whole field shows too. */
const saysMore = (value: unknown, shown: ReadonlySet<string>, named: (item: Input) => string | undefined): boolean =>
  (Array.isArray(value) ? value : [value]).some((item) => item && typeof item === "object" && Object.entries(item).some(([field, inner]) => !shown.has(field) && !isEmpty(inner) && inner !== named(item as Input)));

/** What a picture or a video says of itself. */
const mediaName = (item: Input): string | undefined => firstText(item.alt, item.name);

/** A post's images and videos: `{ url }`, `{ path }` or a link, one or a list (as the API reads them, `cardImageUrls`). */
function mediaOf(value: unknown): PreviewMedia[] {
  const list = Array.isArray(value) ? value : isEmpty(value) ? [] : [value];
  return list.map((one) => {
    const item = (typeof one === "string" ? { url: one } : one && typeof one === "object" ? one : {}) as Input;
    const [url, path, alt] = [item.url, item.path, item.alt].map((field) => (typeof field === "string" && field ? field : null));
    const from = path ?? url ?? "";
    return {
      kind: /\.(mp4|mov|webm)$/i.test(from) || item.kind === "video" ? "video" : "image",
      name: mediaName(item) ?? (from.split("/").pop() || fieldText(one)),
      url,
      path,
      ...(alt ? { alt } : {}),
    };
  });
}

/** What a file goes by on the card: its name, else where it is. */
const fileName = (file: Input): string | undefined => firstText(file.name, file.filename, file.path, file.url);

/** An email's files by name and size. The size is the file's own where its bytes are there, else what the call says. */
function attachmentsOf(value: unknown): EmailPreview["attachments"] {
  const list = Array.isArray(value) ? value : isEmpty(value) ? [] : [value];
  return list.map((item) => {
    if (!item || typeof item !== "object") return { name: fieldText(item), size: null };
    const file = item as Input;
    const bytes = [file.contentBase64, file.content, file.data].map((one) => sentFile(one, 1)?.bytes).find((one) => one !== undefined);
    return { name: fileName(file) ?? "A file with no name", size: bytes ?? (typeof file.size === "number" ? file.size : null) };
  });
}

/** "1 attachment · invoice.pdf (48 KB)", "2 attachments · invoice.pdf (48 KB) · terms.txt (12 B)". */
export function attachmentsLine(attachments: EmailPreview["attachments"]): string {
  const files = attachments.map((file) => (file.size === null ? file.name : `${file.name} (${sizeLabel(file.size)})`));
  return [`${files.length} attachment${files.length === 1 ? "" : "s"}`, ...files].join(" · ");
}

/** A field's value as text, whole. Only a file sent as letters shows by its size. */
export function fieldText(value: unknown): string {
  if (value === undefined || value === null) return "";
  const file = fileText(value);
  if (file) return file;
  return typeof value === "object" ? JSON.stringify(value, (_, inner: unknown) => fileText(inner) ?? inner, 2) : String(value);
}

/** Letters a value has at least before it counts as a file: shorter ones show as they are. */
const FILE_LETTERS = 1_000;
const DATA_URL = /^data:([\w.+-]+\/[\w.+-]+)?(?:;[\w=.-]+)*;base64,/;

function fileText(value: unknown): string | null {
  const file = sentFile(value, FILE_LETTERS);
  return file && `A file, ${sizeLabel(file.bytes)}${file.type ? ` (${file.type})` : ""}`;
}

/** A file in a call: its letters, or on a card that is too big to hold them, `{ leftOut }` with their bytes and nothing else. */
function sentFile(value: unknown, atLeast: number): { bytes: number; type: string | null } | null {
  const leftOut = value && typeof value === "object" && Object.keys(value).length === 1 ? (value as Input).leftOut : undefined;
  if (typeof leftOut === "number") return { bytes: leftOut, type: null };
  if (typeof value !== "string" || value.length < atLeast) return null;
  const head = DATA_URL.exec(value);
  const letters = head ? value.slice(head[0].length) : value;
  if (letters.length < atLeast || !isBase64(letters)) return null;
  const count = letters.replace(/[\s=]+/g, "").length;
  return { bytes: Math.floor((count * 3) / 4), type: head?.[1] ?? null };
}

/**
 * One line of base64, or lines of 60 letters or more, as mail wraps them: a list of single words is
 * text. Read line by line, since one pattern for all of it fails on a file of some megabytes.
 */
function isBase64(letters: string): boolean {
  const lines = letters.trimEnd().split(/\r?\n/);
  const last = lines.pop()!.replace(/={1,2}$/, "");
  return last !== "" && lines.every((line) => line.length >= 60) && ![...lines, last].some((line) => /[^A-Za-z0-9+/]/.test(line));
}
