import { useState, type ReactNode } from "react";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { ArrowDown01Icon, ArrowRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { initials } from "@/lib/api/use-workspace";
import { NodeIcon } from "@/features/files/node-icon";
import type { SingleRecord } from "./record-parse";
import type { RecordSavedFile } from "./record-state";
import { ActionRow, CARD_CLASS, OpenInPlugin, SourceStrip, TONE_CLASS, whenLabel } from "./record-bits";

/*
 * One record an agent read from a plugin (Paper "Chat · Record cards library", board 06): open by
 * default with everything it holds, since it lives only in this chat until it's saved. The
 * source strip on top; a 40px header row like a workspace record's (chevron lane 14, a 24px
 * avatar or tile, the title and a muted suffix, the time in an 84px lane or the amount); then,
 * indented, the meta line, the body, the attachments or the fields, the agent's note and the
 * actions. Once saved, it opens closed, like the workspace's own records.
 */

export interface RecordCardActions {
  onSave: (() => void) | null;
  onOpenSaved: ((file: RecordSavedFile) => void) | null;
  onMakeTask: (() => void) | null;
  saving: boolean;
}

export function RecordCard({
  record,
  saved,
  actions,
  renderBody,
  now,
}: {
  record: SingleRecord;
  saved: RecordSavedFile | null;
  actions: RecordCardActions | null;
  /** The body through the chat's Markdown renderer. */
  renderBody: (markdown: string) => ReactNode;
  now?: Date;
}) {
  // Open until it's saved; a saved record starts closed, and the person can open it again.
  const [open, setOpen] = useState(!saved);
  const [wasSaved, setWasSaved] = useState(Boolean(saved));
  if (Boolean(saved) !== wasSaved) {
    setWasSaved(Boolean(saved));
    if (saved) setOpen(false);
  }
  const time = whenLabel(record.when, now);
  return (
    <div className={CARD_CLASS} data-plugin-record="one">
      <SourceStrip source={record.source} kind={record.kind} saved={saved} onOpenSaved={actions?.onOpenSaved ?? undefined} />
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex h-10 shrink-0 items-center gap-2 pr-3 pl-2.5 text-left outline-none hover:bg-accent/60 focus-visible:bg-accent/60"
      >
        <span className="flex w-3.5 shrink-0 justify-center text-muted-foreground">
          <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3" />
        </span>
        {record.person ? (
          <Avatar size="sm" aria-hidden>
            <AvatarFallback>{initials(record.person.name)}</AvatarFallback>
          </Avatar>
        ) : (
          <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-sm bg-muted text-2xs font-semibold text-foreground">
            {record.title.charAt(0).toUpperCase()}
          </span>
        )}
        <span className="min-w-0 flex-1 truncate text-sm leading-5">
          <span className="font-medium text-foreground">{record.title}</span>
          {record.subtitle ? <span className="text-xs text-muted-foreground"> · {record.subtitle}</span> : null}
        </span>
        {record.amount ? (
          <span className="shrink-0 text-[15px] leading-5 font-semibold tracking-[-0.01em] text-foreground">{record.amount}</span>
        ) : time ? (
          <span className="w-[84px] shrink-0 truncate text-right text-xs text-muted-foreground">{time}</span>
        ) : null}
      </button>
      {open ? (
        {/* 4px on top + the 10px under the 40px row's 20px title line = 14px, the same as the bottom. */}
        <div className="flex min-w-0 flex-col gap-3 pt-1 pr-3.5 pb-3.5 pl-[46px]">
          {record.meta ? <p className="text-xs text-muted-foreground">{record.meta}</p> : null}
          {record.amount && time ? <p className="text-xs text-muted-foreground">{time}</p> : null}
          {record.fields.length ? (
            <dl className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-3 gap-y-3">
              {record.fields.map((field, index) => (
                <div key={index} className="flex min-w-0 flex-col gap-0.5 text-xs">
                  <dt className="truncate text-muted-foreground">{field.label}</dt>
                  <dd className={cn("break-words text-foreground", field.tone && TONE_CLASS[field.tone])}>{field.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {record.body ? <div className="min-w-0">{renderBody(record.body)}</div> : null}
          {record.attachments.length ? (
            <div className="flex flex-wrap gap-2">
              {record.attachments.map((file, index) => (
                <Attachment key={index} name={file.name} size={file.size} url={file.url} />
              ))}
            </div>
          ) : null}
          {record.note ? <p className="text-reading text-muted-foreground">{record.note}</p> : null}
          {actions || record.source.url ? (
            <ActionRow>
              {actions?.onSave && !saved ? (
                <Button size="sm" loading={actions.saving} disabled={actions.saving} onClick={actions.onSave}>
                  Save to Files
                </Button>
              ) : null}
              {actions?.onOpenSaved && saved ? (
                <Button size="sm" variant="ghost" onClick={() => actions.onOpenSaved?.(saved)}>
                  Open saved file
                </Button>
              ) : null}
              {actions?.onMakeTask ? (
                <Button size="sm" variant="ghost" onClick={actions.onMakeTask}>
                  Make a task
                </Button>
              ) : null}
              {record.source.url ? <OpenInPlugin plugin={record.source.plugin} url={record.source.url} /> : null}
            </ActionRow>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** An attachment: its file icon, name and size; a link to it in the plugin when there is one. */
function Attachment({ name, size, url }: { name: string; size: string | null; url: string | null }) {
  const inner = (
    <>
      <NodeIcon name={name} role="file" strokeWidth={1.75} className="size-3.5 shrink-0" />
      <span className="truncate text-foreground/80">{name}</span>
      {size ? <span className="shrink-0 text-muted-foreground">{size}</span> : null}
    </>
  );
  const className = "flex h-7 max-w-72 items-center gap-1.5 rounded-sm border border-border px-2.5 text-xs outline-none";
  return url ? (
    <a href={url} target="_blank" rel="noopener noreferrer" title={name} className={cn(className, "hover:bg-accent focus-visible:bg-accent")}>
      {inner}
    </a>
  ) : (
    <span title={name} className={className}>
      {inner}
    </span>
  );
}
