/*
 * A write card's `plugin` as the run's events and the approvals list send it (contracts/plugins.md,
 * "Approval cards for writes"), read defensively: a card this page can't read shows as any other.
 */
import type { PluginApproval } from "./types";

/** Reads an approval's `plugin` as the API sends it; null on other cards, or one this page can't read. */
export function readPluginApproval(value: unknown): PluginApproval | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Partial<PluginApproval>;
  const preview = data.preview as { kind?: unknown } | undefined;
  if (!data.account || typeof data.account !== "object" || !preview || !["email", "post", "message", "fields"].includes(String(preview.kind))) return null;
  const items = typeof data.items === "number" && data.items > 0 ? data.items : 1;
  const inputs = readCalls(data.inputs, items);
  return {
    account: data.account,
    api: data.api ?? { sku: "", title: "" },
    ability: data.ability ?? { id: "change", label: "" },
    items,
    ...(inputs ? { inputs } : {}),
    ...(data.tooBig === true ? { tooBig: true } : {}),
    preview: normalizePreview(data.preview!),
    rule: data.rule ?? { label: "changes ask a person", source: "account" },
    notes: Array.isArray(data.notes) ? data.notes.filter((note): note is string => typeof note === "string") : [],
    editable: data.editable === true,
    waitsUntil: typeof data.waitsUntil === "string" ? data.waitsUntil : null,
    ...(data.waiting === true ? { waiting: true } : {}),
    ...(typeof data.replaces === "string" && data.replaces ? { replaces: data.replaces } : {}),
    ...(typeof data.replacedBy === "string" && data.replacedBy ? { replacedBy: data.replacedBy } : {}),
  };
}

/** The card's calls when all of them came: one object per item. */
function readCalls(value: unknown, items: number): PluginApproval["inputs"] | null {
  const whole = Array.isArray(value) && value.length === items && value.every((call) => call && typeof call === "object" && !Array.isArray(call));
  return whole ? (value as PluginApproval["inputs"]) : null;
}

function normalizePreview(preview: PluginApproval["preview"]): PluginApproval["preview"] {
  const list = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
  if (preview.kind === "email") {
    return { ...preview, to: list(preview.to), cc: list(preview.cc), bcc: list(preview.bcc), subject: preview.subject ?? "", body: preview.body ?? "", attachments: Array.isArray(preview.attachments) ? preview.attachments : [], messages: preview.messages ?? 1 };
  }
  if (preview.kind === "post") return { ...preview, text: preview.text ?? "", media: Array.isArray(preview.media) ? preview.media : [], visibility: preview.visibility ?? null };
  if (preview.kind === "message") return { ...preview, text: preview.text ?? "", media: Array.isArray(preview.media) ? preview.media : [] };
  return { ...preview, rows: Array.isArray(preview.rows) ? preview.rows : [] };
}
