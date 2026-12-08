import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Card } from "@otterflo/ui/components/card";
import { Input } from "@otterflo/ui/components/input";
import { Textarea } from "@otterflo/ui/components/textarea";
import { Alert02Icon, ArrowRight01Icon, Cancel01Icon, Clock01Icon, HugeiconsIcon, Image01Icon, AgentSparkleIcon, Shield01Icon, Video01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { env } from "@/env";
import { useApiImage } from "@/features/desktop/api-image";
import { initials } from "@/lib/api/use-workspace";
import { firstName } from "@/features/chats/format";
import { cardAccount, editedInputs, editLabel, hasEdits, recipients, sendLabel, type CardEdits } from "./format";
import { ProviderTile } from "./provider-tile";
import type { EmailPreview, FieldsPreview, MessagePreview, PluginApproval, PostPreview, PreviewMedia } from "./types";

/*
 * A write to an app account asks first (W125): the same card as a push to GitHub, now showing
 * exactly what goes out. An email shows every address, its subject and its text; a batch is one
 * card ("Send this email to 3 people?"); a post shows its text and image. The person the run acts
 * for sends it (⌘↵), edits it first ("Edit the draft", "Edit the post"), or says Not now (⌘⌫).
 * There is no Always allow: an account's rules change only in its rules.
 */

/** What the card needs of an approval (chats' and tasks' approvals both have it). */
export interface PluginCardApproval {
  id: string;
  title: string;
  input: unknown;
  inputTruncated?: boolean;
  requestedFor: { userId: string; name: string };
  plugin: PluginApproval;
}

export type PluginDecision = "allow_once" | "deny";

export function PluginApprovalCard({
  approval,
  agentName,
  viewerId,
  deciding,
  denying = false,
  onDecide,
  className,
}: {
  approval: PluginCardApproval;
  agentName: string;
  viewerId: string;
  /** The answer on its way to the API. */
  deciding: PluginDecision | "always_allow" | undefined;
  /** The chat asked to deny it from outside the card (⌘⌫ in the chat): Not now, at once. */
  denying?: boolean;
  /** `inputs`: the edited calls, one per item, null for one taken out. */
  onDecide: (decision: PluginDecision, inputs?: Array<Record<string, unknown> | null>) => void;
  className?: string;
}) {
  const plugin = approval.plugin;
  const mine = approval.requestedFor.userId === viewerId;
  const input = approval.input && typeof approval.input === "object" && !Array.isArray(approval.input) ? (approval.input as Record<string, unknown>) : {};
  const truncated = approval.inputTruncated === true || input.inputTruncated === true;
  const [editing, setEditing] = useState(false);
  const [edits, setEdits] = useState<CardEdits>({});
  const busy = deciding !== undefined;
  const edited = hasEdits(plugin, edits);
  const removed = new Set(edits.removed ?? []);
  const left = recipients(plugin).filter((address) => !removed.has(address));
  const items = plugin.preview.kind === "email" && removed.size ? Math.max(1, plugin.items - countDropped(plugin, input, edits)) : plugin.items;
  const edit = editLabel(plugin);

  const denied = useRef(false);
  useEffect(() => {
    if (!denying || denied.current || !mine) return;
    denied.current = true;
    onDecide("deny");
  }, [denying, mine, onDecide]);

  const send = () => {
    if (truncated) return;
    onDecide("allow_once", edited ? editedInputs(plugin, input, edits) : undefined);
  };

  return (
    <Card data-approval-card={approval.id} aria-label={approval.title} className={cn("gap-3 rounded-lg border-border bg-background p-3.5 shadow-xs", className)}>
      <div className="flex items-start gap-3">
        <ProviderTile provider={plugin.account.provider} name={plugin.account.providerName} size={28} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-semibold text-foreground">{editing && plugin.preview.kind === "email" && left.length !== recipients(plugin).length ? titleFor(plugin, left.length) : approval.title}</span>
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span className="flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-agent-tint">
              <HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={1.75} aria-hidden className="size-2.5 text-agent" />
            </span>
            <span className="shrink-0">{agentName}</span>
            <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
            <span className="min-w-0 truncate">{cardAccount(plugin)}</span>
          </span>
        </div>
      </div>

      <Preview approvalId={approval.id} plugin={plugin} editing={editing && mine} edits={edits} onEdit={(next) => setEdits((previous) => ({ ...previous, ...next }))} />

      <div className="flex flex-wrap items-center gap-1.5">
        <Chip>
          <HugeiconsIcon icon={Shield01Icon} strokeWidth={2} aria-hidden className="size-3 text-foreground" />
          Rule: {plugin.rule.label}
        </Chip>
        {plugin.notes.length ? <Chip>{plugin.notes.join(" · ")}</Chip> : null}
      </div>

      {truncated ? (
        <p className="flex items-start gap-1.5 text-xs text-warning">
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          {mine ? `Part of this was cut, so it can’t go out from here. Say Not now, and ask ${agentName} to send less at once.` : "Part of this was cut, so it can’t go out."}
        </p>
      ) : null}

      {mine ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button shortcut="mod+enter" className="h-7.5" loading={deciding === "allow_once" || deciding === "always_allow"} disabled={truncated || (busy && deciding === "deny") || (editing && left.length === 0)} onClick={send}>
            {sendLabel(plugin, items, left.length)}
          </Button>
          {edit && !truncated ? (
            editing ? (
              <Button
                variant="outline"
                className="h-7.5"
                disabled={busy}
                onClick={() => {
                  setEdits({});
                  setEditing(false);
                }}
              >
                {edited ? "Undo the changes" : "Stop editing"}
              </Button>
            ) : (
              <Button variant="outline" className="h-7.5" disabled={busy} onClick={() => setEditing(true)}>
                {edit}
              </Button>
            )
          ) : null}
          <Button variant="ghost" shortcut="mod+backspace" className="h-7.5" loading={deciding === "deny"} disabled={busy && deciding !== "deny"} onClick={() => onDecide("deny")}>
            Not now
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-1.5 text-xs font-medium text-warning">
          <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
          Waiting for {firstName(approval.requestedFor.name)}
        </div>
      )}
    </Card>
  );
}

/** "Send this email to 2 people?" once a recipient is taken out. */
function titleFor(plugin: PluginApproval, people: number): string {
  if (plugin.ability.id === "draft") return people === 1 ? "Save this draft?" : `Save ${people} drafts?`;
  return people === 1 ? "Send this email to 1 person?" : `Send this email to ${people} people?`;
}

/** How many calls taking addresses out drops. */
function countDropped(plugin: PluginApproval, input: Record<string, unknown>, edits: CardEdits): number {
  return editedInputs(plugin, input, edits).filter((call) => call === null).length;
}

function Chip({ children }: { children: ReactNode }) {
  return <span className="flex h-4.5 items-center gap-1 rounded-[4px] border border-border bg-muted px-1.5 text-[11px] leading-3.5 font-medium text-foreground">{children}</span>;
}

/** The plate everything shows on: what will go out, or its fields while editing. */
function Preview({ approvalId, plugin, editing, edits, onEdit }: { approvalId: string | null; plugin: PluginApproval; editing: boolean; edits: CardEdits; onEdit: (edits: CardEdits) => void }) {
  const preview = plugin.preview;
  if (preview.kind === "email") return <EmailPlate preview={preview} editing={editing} edits={edits} onEdit={onEdit} />;
  if (preview.kind === "post") return <PostPlate approvalId={approvalId} plugin={plugin} preview={preview} editing={editing} edits={edits} onEdit={onEdit} />;
  if (preview.kind === "message") return <MessagePlate preview={preview} editing={editing} edits={edits} onEdit={onEdit} />;
  return <FieldsPlate preview={preview} />;
}

const AVATAR_TONES = ["bg-sky-500/15 text-sky-700 dark:text-sky-300", "bg-pink-500/15 text-pink-700 dark:text-pink-300", "bg-success/15 text-success"];

function Address({ address, tone, onRemove }: { address: string; tone: number; onRemove?: () => void }) {
  return (
    <span className="flex h-5.5 items-center gap-1.25 rounded-[11px] border border-border bg-background pr-2 pl-0.75">
      <span aria-hidden className={cn("flex size-4 items-center justify-center rounded-md text-[8px] leading-2.5 font-semibold", AVATAR_TONES[tone % AVATAR_TONES.length])}>
        {initials(address)}
      </span>
      <span className="text-xs text-foreground">{address}</span>
      {onRemove ? (
        <button type="button" aria-label={`Take out ${address}`} onClick={onRemove} className="flex size-3.5 items-center justify-center rounded-[3px] text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2.4} className="size-2.5" />
        </button>
      ) : null}
    </span>
  );
}

function PlateRow({ label, children, align = "center" }: { label: string; children: ReactNode; align?: "center" | "start" }) {
  return (
    <div className={cn("flex gap-2 border-b border-border px-3 py-2", align === "center" ? "items-center" : "items-start")}>
      <span className="w-13 shrink-0 text-xs text-muted-foreground">{label}</span>
      <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

function EmailPlate({ preview, editing, edits, onEdit }: { preview: EmailPreview; editing: boolean; edits: CardEdits; onEdit: (edits: CardEdits) => void }) {
  const removed = new Set(edits.removed ?? []);
  const all = [...new Set([...preview.to, ...preview.cc, ...preview.bcc])];
  const take = (address: string) => onEdit({ removed: [...removed, address] });
  const row = (label: string, list: string[]) => {
    const shown = list.filter((address) => !removed.has(address));
    if (shown.length === 0) return null;
    return (
      <PlateRow label={label}>
        {shown.map((address) => (
          <Address key={address} address={address} tone={all.indexOf(address)} onRemove={editing && all.length - removed.size > 1 ? () => take(address) : undefined} />
        ))}
      </PlateRow>
    );
  };
  return (
    <div className="flex flex-col rounded-sm border border-border bg-muted">
      {row("To", preview.to)}
      {row("Cc", preview.cc)}
      {row("Bcc", preview.bcc)}
      <PlateRow label="Subject">
        {editing ? (
          <Input aria-label="Subject" value={edits.subject ?? preview.subject} onChange={(event) => onEdit({ subject: event.target.value })} className="h-7 bg-background" />
        ) : (
          <span className="text-sm font-medium text-foreground">{preview.subject}</span>
        )}
      </PlateRow>
      <div className="flex flex-col gap-1.5 px-3 py-2.5">
        {editing ? (
          <Textarea aria-label="Text" value={edits.body ?? preview.body} onChange={(event) => onEdit({ body: event.target.value })} className="min-h-28 rounded-md bg-background leading-[19px]" />
        ) : (
          <p className="text-sm leading-[19px] whitespace-pre-wrap text-foreground">{preview.body}</p>
        )}
        {preview.attachments.length ? (
          <span className="text-xs text-muted-foreground">
            {preview.attachments.length === 1 ? `1 attachment · ${preview.attachments[0]!.name}` : `${preview.attachments.length} attachments`}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function PostPlate({
  approvalId,
  plugin,
  preview,
  editing,
  edits,
  onEdit,
}: {
  approvalId: string | null;
  plugin: PluginApproval;
  preview: PostPreview;
  editing: boolean;
  edits: CardEdits;
  onEdit: (edits: CardEdits) => void;
}) {
  return (
    <div className="flex flex-col gap-2.5 rounded-sm border border-border bg-muted p-3">
      <div className="flex items-center gap-2">
        <ProviderTile provider={plugin.account.provider} name={plugin.account.providerName} size={28} />
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-xs font-semibold text-foreground">{preview.as}</span>
          <span className="truncate text-[11px] leading-3.5 text-muted-foreground">{plugin.account.providerName} · posts now</span>
        </span>
      </div>
      {editing ? (
        <Textarea aria-label="Post" value={edits.text ?? preview.text} onChange={(event) => onEdit({ text: event.target.value })} className="min-h-24 rounded-md bg-background leading-[19px]" />
      ) : (
        <p className="text-sm leading-[19px] whitespace-pre-wrap text-foreground">{preview.text}</p>
      )}
      {preview.media.map((item, index) => (
        <MediaItem key={`${item.name}:${index}`} approvalId={approvalId} item={item} />
      ))}
    </div>
  );
}

/**
 * Where the card's image from another site loads from: Otterflo's API fetches it for the people who
 * see the card (contracts/plugins.md, "Images on a card"), since the app's content policy loads
 * images only from Otterflo's own services.
 */
export function cardImageSrc(approvalId: string, url: string): string {
  return `${env.apiUrl}/v1/approvals/${encodeURIComponent(approvalId)}/media?url=${encodeURIComponent(url)}`;
}

/**
 * An image or video the post carries: the image itself, through the API, or its name when it can't
 * show (the API refused it: not a plain image, too large, on a private network; or a video, which
 * never plays here).
 */
function MediaItem({ approvalId, item }: { approvalId: string | null; item: PreviewMedia }) {
  const [failed, setFailed] = useState(false);
  // In the desktop app the image is fetched with the account's token first (features/desktop/api-image.ts).
  const src = useApiImage(item.kind === "image" && item.url && approvalId ? cardImageSrc(approvalId, item.url) : null);
  if (src === undefined) return <span aria-hidden className="block h-60 w-full rounded-md bg-muted" />;
  if (src && !failed) {
    return <img src={src} alt={item.name} onError={() => setFailed(true)} className="max-h-60 w-full rounded-md object-cover" />;
  }
  return (
    <span className="flex h-7 w-fit max-w-full items-center gap-1.5 rounded-md border border-border bg-background px-2 text-xs text-foreground">
      <HugeiconsIcon icon={item.kind === "video" ? Video01Icon : Image01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate">{item.name}</span>
    </span>
  );
}

function MessagePlate({ preview, editing, edits, onEdit }: { preview: MessagePreview; editing: boolean; edits: CardEdits; onEdit: (edits: CardEdits) => void }) {
  return (
    <div className="flex flex-col rounded-sm border border-border bg-muted">
      <PlateRow label="To">
        <span className="text-sm font-medium text-foreground">{preview.to}</span>
      </PlateRow>
      <div className="px-3 py-2.5">
        {editing ? (
          <Textarea aria-label="Message" value={edits.text ?? preview.text} onChange={(event) => onEdit({ text: event.target.value })} className="min-h-20 rounded-md bg-background" />
        ) : (
          <p className="text-sm leading-[19px] whitespace-pre-wrap text-foreground">{preview.text}</p>
        )}
      </div>
    </div>
  );
}

function FieldsPlate({ preview }: { preview: FieldsPreview }) {
  return (
    <div className="flex flex-col rounded-sm border border-border bg-muted">
      {preview.rows.map((row) => (
        <PlateRow key={row.label} label={row.label} align="start">
          <span className="text-sm break-words whitespace-pre-wrap text-foreground">{row.value}</span>
        </PlateRow>
      ))}
    </div>
  );
}

/**
 * The card's middle alone, for a list that keeps its own buttons (the Inbox): what goes out, and
 * its chips. Without the card's id its images show by name.
 */
export function PluginPreviewBody({ plugin, approvalId = null }: { plugin: PluginApproval; approvalId?: string | null }) {
  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      <Preview approvalId={approvalId} plugin={plugin} editing={false} edits={{}} onEdit={() => undefined} />
      <div className="flex flex-wrap items-center gap-1.5">
        <Chip>
          <HugeiconsIcon icon={Shield01Icon} strokeWidth={2} aria-hidden className="size-3 text-foreground" />
          Rule: {plugin.rule.label}
        </Chip>
        {plugin.notes.length ? <Chip>{plugin.notes.join(" · ")}</Chip> : null}
      </div>
    </div>
  );
}
