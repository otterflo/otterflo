import { useState } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { cn } from "@otterflo/ui/lib/utils";
import { env } from "@/env";
import { useOnCardPage } from "@/features/chats/waiting-card";
import { useApiImage } from "@/features/desktop/api-image";
import type { CallPreview } from "./card-calls";
import type { CallTexts } from "./format";
import { ProviderTile } from "./provider-tile";
import type { PluginApproval, PreviewMedia } from "./types";
import type { WriteCall } from "./use-write-card";
import { Row, Said, Words, WordsField, type CallPlace } from "./write-parts";

type Shown<Kind extends CallPreview["kind"]> = Extract<CallPreview, { kind: Kind }>;

interface TextCall {
  call: WriteCall;
  place: CallPlace;
  editing: boolean;
  texts: CallTexts;
  reach: string | null;
  onText: (texts: CallTexts) => void;
}

/** A post as it will look: who posts it, its words, its pictures, and who sees it. */
export function PostView({ approvalId, plugin, call, place, editing, texts, reach, onText }: TextCall & { approvalId: string | null; plugin: PluginApproval }) {
  const page = useOnCardPage();
  const preview = call.shows as Shown<"post">;
  const written = call.wrote as Shown<"post">;
  const { provider, providerName } = plugin.account;
  return (
    <>
      <div className="flex min-w-0 items-center gap-2.5">
        <ProviderTile provider={provider} name={providerName} size={page ? 32 : 24} />
        <span className="flex min-w-0 flex-col">
          <span className="text-sm font-medium wrap-anywhere text-foreground">{preview.as}</span>
          <span className="text-xs text-muted-foreground">{providerName}</span>
        </span>
      </div>
      {editing ? <WordsField label="Post" value={texts.text ?? written.text} reach={reach} onChange={(text) => onText({ text })} /> : <Words text={preview.text} place={place} />}
      {preview.media.map((item, index) => (
        <MediaItem key={`${item.url ?? item.path ?? item.name}:${index}`} approvalId={approvalId} item={item} />
      ))}
      {preview.more.length ? (
        <div className={cn("flex min-w-0 flex-col", page ? "gap-2" : "gap-1.5")}>
          {preview.more.map((row) => (
            <Row key={row.field} label={row.label}>
              <Said>{row.value}</Said>
            </Row>
          ))}
        </div>
      ) : null}
    </>
  );
}

/** A message: where it goes, and its words. */
export function MessageView({ call, place, editing, texts, reach, onText }: TextCall) {
  const preview = call.shows as Shown<"message">;
  const written = call.wrote as Shown<"message">;
  return (
    <>
      <div className="flex min-w-0 flex-col gap-1.5">
        <Row label="To">
          <span className="text-sm font-medium wrap-anywhere">{preview.to}</span>
        </Row>
        {preview.more.map((row) => (
          <Row key={row.field} label={row.label}>
            <Said>{row.value}</Said>
          </Row>
        ))}
      </div>
      {editing ? <WordsField label="Message" value={texts.text ?? written.text} reach={reach} onChange={(text) => onText({ text })} /> : <Words text={preview.text} place={place} />}
    </>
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
  const page = useOnCardPage();
  const [failed, setFailed] = useState(false);
  // In the desktop app the image is fetched with the account's token first (features/desktop/api-image.ts).
  const src = useApiImage(item.kind === "image" && item.url && approvalId ? cardImageSrc(approvalId, item.url) : null);
  if (src === undefined) return <span aria-hidden className="block h-60 w-full rounded-md bg-muted" />;
  if (src && !failed) {
    return (
      <>
        {/* All of it, in its own shape. */}
        <img src={src} alt={item.name} onError={() => setFailed(true)} className={cn("max-w-full self-start rounded-md", page ? "max-h-[420px]" : "max-h-60")} />
        {item.alt ? <span className="text-xs wrap-anywhere text-muted-foreground">Alt text: {item.alt}</span> : null}
      </>
    );
  }
  const from = item.path || item.url || item.name;
  return (
    <span className="flex min-h-8 w-fit max-w-full items-center gap-2 rounded-md bg-muted px-2.5 py-1 text-xs text-foreground">
      <ColorIcon name={item.kind === "video" ? "video" : "image"} size={16} />
      <span className="min-w-0 wrap-anywhere">{from.endsWith(item.name) ? from : `${item.name} · ${from}`}</span>
      <span className="shrink-0 text-muted-foreground">can’t be shown here</span>
    </span>
  );
}
