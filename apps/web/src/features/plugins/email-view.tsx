import { IconSlot } from "@otterflo/ui/components/icon-slot";
import { Button } from "@otterflo/ui/components/button";
import { Textarea } from "@otterflo/ui/components/textarea";
import { Undo02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { sizeLabel } from "@/features/chats/uploads";
import { Part, useOnCardPage } from "@/features/chats/waiting-card";
import { FileIcon } from "@/features/files/file-icon";
import type { CallPreview } from "./card-calls";
import { HtmlVersion } from "./email-html";
import type { CallTexts } from "./format";
import { onceEach, type WriteCall } from "./use-write-card";
import { People, Row, Said, Words, WordsField, type CallPlace } from "./write-parts";

export type EmailCall = Extract<CallPreview, { kind: "email" }>;

/** The card's word over a subject, and what stands there when an email has none. */
export const NO_SUBJECT = "No subject";

/** A reply and a forward keep the subject of the message they are about. */
export const keepsSubject = (preview: EmailCall): boolean => Boolean(preview.toWhom || preview.forwards) && !preview.subject;

/** Who sees whose address in the open email, where it goes to more than one person. */
function whoSeesWhom({ to, cc, bcc }: EmailCall): string | null {
  const seen = onceEach([...to, ...cc]).length;
  if (seen > 1) return `One email. They see each other’s addresses${bcc.length ? ", but not the ones in Bcc" : ""}.`;
  return bcc.length ? "One email. Nobody sees the addresses in Bcc." : null;
}

/**
 * An email as it goes out: everyone it goes to, its words, its HTML version and its files. On a page of
 * its own the subject is the page's title, and whom it goes to stands under that.
 */
export function EmailView({
  call,
  place,
  tabbed,
  editing,
  editable,
  texts,
  reach,
  onText,
}: {
  call: WriteCall;
  place: CallPlace;
  /** Its tab says whom it goes to. */
  tabbed: boolean;
  editing: boolean;
  /** People can be taken out of it. */
  editable: boolean;
  texts: CallTexts;
  reach: string | null;
  onText: (texts: CallTexts) => void;
}) {
  const page = useOnCardPage();
  const preview = call.shows as EmailCall;
  // Everyone the agent named, also who was taken out: they can be put back.
  const original = call.wrote as EmailCall;
  if (call.change === "out") return <TakenOut onPutBack={editable ? () => call.putBack() : undefined} />;
  // A tab names the one it is for. On a page the title's line does, when it goes to nobody else.
  const everyone = onceEach([...original.to, ...original.cc, ...original.bcc]).length;
  const named = original.to.length === 1 && (tabbed || (page && everyone === 1 && !preview.toWhom));
  const people = original.to.length > 0 && !named;
  const rows = [
    people ? <People key="to" label="To" addresses={onceEach(original.to)} call={call} editable={editable} /> : null,
    !original.to.length && preview.toWhom && !page ? <Row key="whom" label="To"><Said>{preview.toWhom}</Said></Row> : null,
    original.cc.length ? <People key="cc" label="Cc" addresses={onceEach(original.cc)} call={call} editable={editable} /> : null,
    original.bcc.length ? <People key="bcc" label="Bcc" addresses={onceEach(original.bcc)} call={call} editable={editable} /> : null,
    page || keepsSubject(preview) ? null : (
      <Row key="subject" label="Subject">
        {editing ? <SubjectField value={texts.subject ?? original.subject} onChange={(subject) => onText({ subject })} /> : <Said>{preview.subject || NO_SUBJECT}</Said>}
      </Row>
    ),
    preview.forwards ? <Row key="forwards" label="Forwards"><Said>{preview.forwards}</Said></Row> : null,
    ...preview.more.map((row) => <Row key={row.field} label={row.label}><Said>{row.value}</Said></Row>),
  ].filter(Boolean);
  const body = texts.body ?? original.body;
  const seen = whoSeesWhom(preview);
  return (
    <>
      {rows.length ? <div className={cn("flex min-w-0 flex-col", page ? "gap-2 border-b border-line-subtle pb-4" : "gap-1.5")}>{rows}</div> : null}
      {seen ? <p className={cn("text-muted-foreground", page ? "text-sm" : "text-xs")}>{seen}</p> : null}
      {preview.htmlPart ? (
        <>
          <HtmlVersion html={preview.htmlPart} />
          {preview.body ? (
            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-xs text-muted-foreground">Text version</span>
              <Words text={preview.body} place={place} />
            </div>
          ) : null}
          {/* A change here would miss the version most people read. */}
          {editing ? <p className="text-xs text-muted-foreground">An HTML email’s text can’t be changed here. Say Not now, and ask for the change.</p> : null}
        </>
      ) : editing ? (
        <WordsField label="Text" value={body} reach={reach} onChange={(text) => onText({ body: text })} />
      ) : preview.body.trim() ? (
        <Words text={preview.body} place={place} />
      ) : (
        <p className="text-sm text-muted-foreground">No text</p>
      )}
      {preview.attachments.length ? (
        <ul aria-label="Attachments" className="flex min-w-0 flex-wrap gap-2">
          {preview.attachments.map((file, n) => (
            <li key={n} className={cn("min-w-0", page ? "w-[300px] max-w-full" : "max-w-full")}>
              <Part part={{ key: `${place.id}:file${n}`, kind: "file", label: file.name, in: place }} className="rounded-[10px]">
                <Attachment name={file.name} size={file.size} />
              </Part>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

function Attachment({ name, size }: { name: string; size: number | null }) {
  const page = useOnCardPage();
  return (
    <span className={cn("flex min-w-0 items-center rounded-[10px] bg-muted text-foreground", page ? "min-h-11 gap-2.5 px-3 py-2 text-sm" : "min-h-8 gap-2 px-2.5 py-1 text-xs")}>
      <FileIcon name={name} className={page ? "size-5" : "size-4"} />
      <span dir="auto" className="min-w-0 flex-1 font-medium wrap-anywhere">
        {name}
      </span>
      {size === null ? null : <span className="shrink-0 text-muted-foreground tabular-nums">{sizeLabel(size)}</span>}
    </span>
  );
}

/** The subject while it is changed. A field of one line would hide a line break in it, so this one grows. */
export function SubjectField({ value, onChange, title = false }: { value: string; onChange: (value: string) => void; /** It stands where the page's title does. */ title?: boolean }) {
  return (
    <Textarea
      rows={1}
      dir="auto"
      aria-label="Subject"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={cn("min-h-0 bg-background", title && "-mx-[11px] -my-[5px] w-[calc(100%+22px)] py-1 text-[26px] leading-8 font-semibold tracking-[-0.02em]")}
    />
  );
}

/** An email nobody is left in. It says so until its person puts them back. */
function TakenOut({ onPutBack }: { onPutBack?: () => void }) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-3">
      <p className="text-sm text-muted-foreground">Nobody is left under To, so this email won’t go out.</p>
      {onPutBack ? (
        <Button variant="outline" onClick={onPutBack}>
          <IconSlot icon={Undo02Icon} size={16} />
          Put back
        </Button>
      ) : null}
    </div>
  );
}
