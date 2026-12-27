import { useMemo, useState, type ReactNode } from "react";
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
import { attachmentsLine, cardPages, shownWhole, type CallPreview, type CallRow, type CardPage } from "./card-calls";
import { HtmlVersion } from "./email-html";
import { cardAccount, editedInputs, editLabel, editReach, goingOut, hasEdits, notNowKey, sendLabel, stillIn, titleFor, withoutAddress, withText, type CallEdits, type CallTexts, type CardEdits } from "./format";
import { ProviderTile } from "./provider-tile";
import type { PluginApproval, PreviewMedia } from "./types";

/*
 * A write to an app account asks first (W125): the same card as a push to GitHub, now showing
 * exactly what goes out, read from the call itself (card-calls.ts). An email shows every address,
 * its subject, its text, its HTML version and its files; a batch is one card ("Send this email to 3 people?") with a
 * page for each email that differs; a post shows its text and image. A card that can't show all of
 * it can't send it. The person the run acts for sends it (⌘↵), edits it first ("Edit the draft", "Edit the post"), or says Not now (⌘⌫).
 * Its keys work inside the card only, never from the chat's message box (features/chats/keys.ts).
 * There is no Always allow: an account's rules change only in its rules.
 */

/** What the card needs of an approval (chats' and tasks' approvals both have it). */
export interface PluginCardApproval {
  id: string;
  title: string;
  requestedFor: { userId: string; name: string };
  plugin: PluginApproval;
}

export type PluginDecision = "allow_once" | "deny";

export function PluginApprovalCard({
  approval,
  agentName,
  viewerId,
  deciding,
  onDecide,
  className,
}: {
  approval: PluginCardApproval;
  agentName: string;
  viewerId: string;
  /** The answer on its way to the API. */
  deciding: PluginDecision | "always_allow" | undefined;
  /** `inputs`: the edited calls, one per item, null for one taken out. */
  onDecide: (decision: PluginDecision, inputs?: Array<Record<string, unknown> | null>) => void;
  className?: string;
}) {
  const plugin = approval.plugin;
  const mine = approval.requestedFor.userId === viewerId;
  const whole = shownWhole(plugin);
  const [editing, setEditing] = useState(false);
  const [edits, setEdits] = useState<CardEdits>([]);
  const busy = deciding !== undefined;
  const edited = hasEdits(plugin, edits);
  const left = goingOut(plugin, edits);
  const { page, ...pages } = useCardPages(plugin);
  const calls = editedInputs(plugin, edits);
  const edit = editLabel(plugin);

  const send = () => {
    if (!whole) return;
    onDecide("allow_once", edited ? editedInputs(plugin, edits) : undefined);
  };

  return (
    // A click on it takes the focus, so its keys work.
    <Card tabIndex={-1} data-approval-card={approval.id} data-goes-out aria-label={approval.title} className={cn("gap-3 rounded-lg border-border bg-background p-3.5 shadow-xs", className)}>
      <div className="flex items-start gap-3">
        <ProviderTile provider={plugin.account.provider} name={plugin.account.providerName} size={28} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-semibold text-foreground">{edits.some((call) => call.removed) ? titleFor(plugin, left, pages.pages.length === 1) : approval.title}</span>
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

      <Preview
        approvalId={approval.id}
        plugin={plugin}
        page={page}
        {...pages}
        change={(one) => (one.calls.every((n) => calls[n] === null) ? "out" : one.calls.some((n) => calls[n] !== plugin.inputs?.[n]) ? "edited" : null)}
        editing={editing && mine}
        edits={edits[page.calls[0]!] ?? {}}
        reach={editReach(plugin, left.calls)}
        onText={(texts) => setEdits((previous) => withText(plugin, previous, page.calls[0]!, texts))}
        takeOut={(address) => {
          const without = withoutAddress(plugin, edits, page.calls, address);
          return goingOut(plugin, without).calls ? () => setEdits(without) : undefined;
        }}
      />

      <div className="flex flex-wrap items-center gap-1.5">
        <Chip>
          <HugeiconsIcon icon={Shield01Icon} strokeWidth={2} aria-hidden className="size-3 text-foreground" />
          Rule: {plugin.rule.label}
        </Chip>
        {/* "3 separate emails": no longer true once one was taken out. The title counts what is left. */}
        {plugin.notes.length && left.calls === plugin.items ? <Chip>{plugin.notes.join(" · ")}</Chip> : null}
      </div>

      {whole ? null : <CutNote mine={mine} agentName={agentName} />}

      {mine ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            shortcut="mod+enter"
            className="h-7.5"
            loading={deciding === "allow_once" || deciding === "always_allow"}
            disabled={!whole || (busy && deciding === "deny") || left.calls === 0}
            onClick={(event) => {
              // A double click's second half was for what stood here before: a step that opened, another card.
              if (event.detail <= 1) send();
            }}
          >
            {sendLabel(plugin, left.calls, left.people.length)}
          </Button>
          {edit ? (
            editing ? (
              <Button
                variant="outline"
                className="h-7.5"
                disabled={busy}
                onClick={() => {
                  setEdits([]);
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
          <Button variant="ghost" shortcut={notNowKey(editing)} className="h-7.5" loading={deciding === "deny"} disabled={busy && deciding !== "deny"} onClick={() => onDecide("deny")}>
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

/** Why a card that couldn't come whole can't go out, and what to do about it. */
function CutNote({ mine, agentName }: { mine: boolean; agentName: string }) {
  return (
    <p className="flex items-start gap-1.5 text-xs text-warning">
      <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      {mine ? `Part of this was cut, so it can’t go out from here. Say no, and ask ${agentName} to send less at once.` : "Part of this was cut, so it can’t go out."}
    </p>
  );
}

function Chip({ children }: { children: ReactNode }) {
  return <span className="flex h-4.5 items-center gap-1 rounded-[4px] border border-border bg-muted px-1.5 text-[11px] leading-3.5 font-medium text-foreground">{children}</span>;
}

/** The card's pages, and the one that is open. Read once per card, not on every key typed: a call holds its files too. */
function useCardPages(plugin: PluginApproval) {
  const pages = useMemo(() => cardPages(plugin), [plugin]);
  const [open, onOpen] = useState(0);
  return { pages, page: pages[open] ?? pages[0]!, onOpen };
}

/** The plate everything shows on: what will go out, or its fields while editing. A batch opens one of its calls at a time. */
function Preview({
  approvalId,
  plugin,
  page,
  pages,
  onOpen,
  change = () => null,
  ...editor
}: { approvalId: string | null; plugin: PluginApproval; page: CardPage; change?: (page: CardPage) => "edited" | "out" | null } & Omit<ReturnType<typeof useCardPages>, "page"> & Editor) {
  const { preview } = page;
  return (
    <div className="flex flex-col rounded-sm border border-border bg-muted">
      {pages.length > 1 ? (
        <PlateRow label={`${pages.indexOf(page) + 1} of ${pages.length}`} align="start">
          {pages.map((one, n) => (
            <button
              key={n}
              type="button"
              aria-pressed={one === page}
              onClick={() => onOpen(n)}
              className={cn(
                "flex h-5.5 max-w-full items-center rounded-[11px] border px-2 text-xs outline-none",
                one === page ? "border-primary bg-tint text-tint-foreground" : "border-border bg-background text-foreground hover:border-border-focus focus-visible:border-border-focus",
                change(one) === "out" && "line-through opacity-60",
              )}
            >
              <span className="truncate">{change(one) === "edited" ? `${one.label} · edited` : one.label}</span>
            </button>
          ))}
        </PlateRow>
      ) : null}
      {change(page) === "out" ? (
        <p className="px-3 py-2.5 text-sm text-muted-foreground">Nobody is left under To, so this email won’t go out.</p>
      ) : preview.kind === "email" ? (
        <EmailPlate preview={preview} {...editor} />
      ) : preview.kind === "post" ? (
        <PostPlate approvalId={approvalId} plugin={plugin} preview={preview} {...editor} />
      ) : preview.kind === "message" ? (
        <MessagePlate preview={preview} {...editor} />
      ) : (
        <FieldsPlate preview={preview} />
      )}
    </div>
  );
}

/** A plate's fields while its person edits them. */
interface Editor {
  editing: boolean;
  /** What they changed in the call it shows. */
  edits: CallEdits;
  onText: (texts: CallTexts) => void;
  /** Takes an address out; none for the last one, since something has to go out. */
  takeOut: (address: string) => (() => void) | undefined;
  /** In a batch, which of its calls a change goes into. */
  reach: string | null;
}

const Reach = ({ children }: { children: string | null }) => (children ? <span className="text-xs text-muted-foreground">{children}</span> : null);

type Shown<Kind extends CallPreview["kind"]> = Extract<CallPreview, { kind: Kind }>;

const AVATAR_TONES = ["bg-sky-500/15 text-sky-700 dark:text-sky-300", "bg-pink-500/15 text-pink-700 dark:text-pink-300", "bg-success/15 text-success"];

function Address({ address, tone, onRemove }: { address: string; tone: number; onRemove?: () => void }) {
  return (
    <span className="flex min-h-5.5 max-w-full items-center gap-1.25 rounded-[11px] border border-border bg-background pr-2 pl-0.75">
      <span aria-hidden className={cn("flex size-4 shrink-0 items-center justify-center rounded-md text-[8px] leading-2.5 font-semibold", AVATAR_TONES[tone % AVATAR_TONES.length])}>
        {initials(address)}
      </span>
      <span className="min-w-0 text-xs break-all text-foreground">{address}</span>
      {onRemove ? (
        <button type="button" aria-label={`Take out ${address}`} onClick={onRemove} className="flex size-3.5 shrink-0 items-center justify-center rounded-[3px] text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2.4} className="size-2.5" />
        </button>
      ) : null}
    </span>
  );
}

function PlateRow({ label, children, align = "center", wide = false }: { label: string; children: ReactNode; align?: "center" | "start"; wide?: boolean }) {
  return (
    <div className={cn("flex gap-2 border-b border-border px-3 py-2 last:border-b-0", align === "center" ? "items-center" : "items-start")}>
      <span className={cn("shrink-0 text-xs break-words text-muted-foreground", wide ? "w-28" : "max-w-28 min-w-13")}>{label}</span>
      <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

const SaidRow = ({ label, says }: { label: string; says: string }) => (
  <PlateRow label={label} align="start">
    <span className="min-w-0 text-sm break-words whitespace-pre-wrap text-foreground">{says}</span>
  </PlateRow>
);

/** The fields the card has no place of its own for ("Reply to"), so nothing goes out that isn't on it. */
const MoreRows = ({ rows }: { rows: CallRow[] }) => rows.map((row) => <SaidRow key={row.field} label={row.label} says={row.value} />);

function EmailPlate({ preview, editing, edits, onText, takeOut, reach }: { preview: Shown<"email"> } & Editor) {
  const all = [...new Set([...preview.to, ...preview.cc, ...preview.bcc])];
  const row = (label: string, list: string[]) => {
    // Once each, however often the call names them: that is who the buttons count.
    const shown = [...new Set(list)].filter(stillIn(edits));
    if (shown.length === 0) return null;
    return (
      <PlateRow label={label}>
        {shown.map((address) => (
          <Address key={address} address={address} tone={all.indexOf(address)} onRemove={editing ? takeOut(address) : undefined} />
        ))}
      </PlateRow>
    );
  };
  return (
    <>
      {row("To", preview.to) ?? (preview.toWhom ? <SaidRow label="To" says={preview.toWhom} /> : null)}
      {row("Cc", preview.cc)}
      {row("Bcc", preview.bcc)}
      {/* A reply and a forward keep the subject of the message they are about. */}
      {(preview.toWhom || preview.forwards) && !preview.subject ? null : (
        <PlateRow label="Subject">
          {!editing ? (
            <span className="min-w-0 text-sm font-medium break-words whitespace-pre-wrap text-foreground">{preview.subject}</span>
          ) : preview.subject.includes("\n") ? (
            // A one-line field would hide the line break.
            <Textarea aria-label="Subject" value={edits.subject ?? preview.subject} onChange={(event) => onText({ subject: event.target.value })} className="min-h-12 rounded-md bg-background" />
          ) : (
            <Input aria-label="Subject" value={edits.subject ?? preview.subject} onChange={(event) => onText({ subject: event.target.value })} className="h-7 bg-background" />
          )}
        </PlateRow>
      )}
      {preview.forwards ? <SaidRow label="Forwards" says={preview.forwards} /> : null}
      <MoreRows rows={preview.more} />
      <div className="flex flex-col gap-1.5 px-3 py-2.5">
        {preview.htmlPart ? (
          <>
            <HtmlVersion html={preview.htmlPart} />
            {preview.body ? <span className="mt-1.5 text-xs text-muted-foreground">Text version</span> : null}
            {preview.body ? <p className="text-sm leading-5 break-words whitespace-pre-wrap text-foreground">{preview.body}</p> : null}
            {/* A change here would miss the version most people read. */}
            <Reach>{editing ? "An HTML email’s text can’t be changed here. Say Not now, and ask for the change." : null}</Reach>
          </>
        ) : editing ? (
          <>
            <Textarea aria-label="Text" value={edits.body ?? preview.body} onChange={(event) => onText({ body: event.target.value })} className="min-h-28 rounded-md bg-background leading-[19px]" />
            <Reach>{reach}</Reach>
          </>
        ) : (
          <p className="text-sm leading-5 break-words whitespace-pre-wrap text-foreground">{preview.body}</p>
        )}
        {preview.attachments.length ? <span className="text-xs break-words text-muted-foreground">{attachmentsLine(preview.attachments)}</span> : null}
      </div>
    </>
  );
}

function PostPlate({
  approvalId,
  plugin,
  preview,
  editing,
  edits,
  onText,
  reach,
}: {
  approvalId: string | null;
  plugin: PluginApproval;
  preview: Shown<"post">;
} & Editor) {
  return (
    <div className="flex flex-col gap-2.5 p-3">
      <div className="flex items-center gap-2">
        <ProviderTile provider={plugin.account.provider} name={plugin.account.providerName} size={28} />
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-xs font-semibold text-foreground">{preview.as}</span>
          <span className="truncate text-[11px] leading-3.5 text-muted-foreground">{plugin.account.providerName} · posts now</span>
        </span>
      </div>
      {editing ? (
        <>
          <Textarea aria-label="Post" value={edits.text ?? preview.text} onChange={(event) => onText({ text: event.target.value })} className="min-h-24 rounded-md bg-background leading-[19px]" />
          <Reach>{reach}</Reach>
        </>
      ) : (
        <p className="text-sm leading-5 break-words whitespace-pre-wrap text-foreground">{preview.text}</p>
      )}
      {preview.media.map((item, index) => (
        <MediaItem key={`${item.url ?? item.path ?? item.name}:${index}`} approvalId={approvalId} item={item} />
      ))}
      {preview.more.length ? (
        <div className="-mx-3 -mb-3 border-t border-border">
          <MoreRows rows={preview.more} />
        </div>
      ) : null}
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
 * An image or video the post carries: the image itself, through the API, or that it can't be shown
 * (the API refused it: not a plain image, too large, on a private network; or a video, which never
 * plays here) and where to look at it.
 */
function MediaItem({ approvalId, item }: { approvalId: string | null; item: PreviewMedia }) {
  const [failed, setFailed] = useState(false);
  // In the desktop app the image is fetched with the account's token first (features/desktop/api-image.ts).
  const src = useApiImage(item.kind === "image" && item.url && approvalId ? cardImageSrc(approvalId, item.url) : null);
  if (src === undefined) return <span aria-hidden className="block h-60 w-full rounded-md bg-muted" />;
  if (src && !failed) {
    return (
      <>
        <img src={src} alt={item.name} onError={() => setFailed(true)} className="max-h-60 max-w-full self-start rounded-md" />
        {item.alt ? <span className="text-xs break-words text-muted-foreground">Alt text: {item.alt}</span> : null}
      </>
    );
  }
  const from = item.path || item.url || item.name;
  return (
    <span className="flex min-h-7 w-fit max-w-full items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground">
      <HugeiconsIcon icon={item.kind === "video" ? Video01Icon : Image01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 break-words">{from.endsWith(item.name) ? from : `${item.name} · ${from}`}</span>
      <span className="shrink-0 text-muted-foreground">can’t be shown here</span>
    </span>
  );
}

function MessagePlate({ preview, editing, edits, onText, reach }: { preview: Shown<"message"> } & Editor) {
  return (
    <>
      <PlateRow label="To">
        <span className="min-w-0 text-sm font-medium break-words text-foreground">{preview.to}</span>
      </PlateRow>
      <MoreRows rows={preview.more} />
      <div className="flex flex-col gap-1.5 px-3 py-2.5">
        {editing ? (
          <>
            <Textarea aria-label="Message" value={edits.text ?? preview.text} onChange={(event) => onText({ text: event.target.value })} className="min-h-20 rounded-md bg-background" />
            <Reach>{reach}</Reach>
          </>
        ) : (
          <p className="text-sm leading-5 break-words whitespace-pre-wrap text-foreground">{preview.text}</p>
        )}
      </div>
    </>
  );
}

function FieldsPlate({ preview }: { preview: Shown<"fields"> }) {
  return preview.rows.map((row) => (
    <PlateRow key={row.label} label={row.label} align="start" wide>
      <span className="min-w-0 text-sm break-words whitespace-pre-wrap text-foreground">{row.value}</span>
    </PlateRow>
  ));
}

/**
 * The card's middle alone, for a list that keeps its own buttons (the Inbox): what goes out, and
 * its chips, and why it can't go out when it couldn't come whole. Without the card's id its images
 * show by name.
 */
export function PluginPreviewBody({ plugin, approvalId = null, mine, agentName }: { plugin: PluginApproval; approvalId?: string | null; mine: boolean; agentName: string }) {
  const pages = useCardPages(plugin);
  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      <Preview approvalId={approvalId} plugin={plugin} {...pages} editing={false} edits={{}} reach={null} onText={() => undefined} takeOut={() => undefined} />
      <div className="flex flex-wrap items-center gap-1.5">
        <Chip>
          <HugeiconsIcon icon={Shield01Icon} strokeWidth={2} aria-hidden className="size-3 text-foreground" />
          Rule: {plugin.rule.label}
        </Chip>
        {plugin.notes.length ? <Chip>{plugin.notes.join(" · ")}</Chip> : null}
      </div>
      {shownWhole(plugin) ? null : <CutNote mine={mine} agentName={agentName} />}
    </div>
  );
}
