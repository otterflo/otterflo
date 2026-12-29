import { useId, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Face } from "@otterflo/ui/components/face";
import { FactList } from "@otterflo/ui/components/fact-list";
import { OpenChevron } from "@otterflo/ui/components/open-row";
import { cn } from "@otterflo/ui/lib/utils";
import { NodeIcon } from "@/features/files/node-icon";
import { CARD_WORDS, RecordInset, RecordInsetRow } from "../item-cards/records/record-panel";
import { RECORD_ROW, RECORD_WORDS, RecordFacts, type RecordFact } from "../item-cards/records/record-row";
import type { SingleRecord } from "./record-parse";
import type { RecordSavedFile } from "./record-state";
import { ActionRow, CARD_CLASS, KindIcon, OpenInPlugin, SavedTo, TONE_CLASS, whenWords } from "./record-bits";

/*
 * One record an agent read from a plugin: a row like a workspace record's (what it is, its name, and in
 * quiet words who it is from, the plugin, when it was and its amount), and under it all it holds. It
 * starts open, since it lives only in this chat until it is saved. Once saved it closes, and a line under
 * it says where it went.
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
  const [savedBefore] = useState(Boolean(saved));
  const panel = useId();

  const { source, person } = record;
  const time = whenWords(record.when, now);
  const facts: RecordFact[] = [
    ...(record.subtitle ? [{ text: record.subtitle, cut: true }] : []),
    { text: source.plugin },
    ...(time ? [{ text: time }] : []),
    ...(record.amount ? [{ text: record.amount, tone: "strong" as const }] : []),
  ];
  const onSave = saved ? null : actions?.onSave;
  return (
    <div className={CARD_CLASS} data-plugin-record="one">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? panel : undefined}
        title={open ? undefined : record.title}
        onClick={() => setOpen(!open)}
        className={cn(RECORD_ROW, "w-full text-left outline-none hover:bg-accent focus-visible:bg-accent")}
      >
        <KindIcon kind={record.kind} />
        <span className={RECORD_WORDS}>
          <span dir="auto" className={cn("min-w-0 flex-auto text-left text-sm font-medium text-foreground", open ? "wrap-anywhere" : "truncate")}>
            {record.title}
          </span>
          <RecordFacts facts={facts} whole={open} />
        </span>
        {person ? <Face name={person.name} size={20} /> : null}
        <OpenChevron open={open} />
      </button>
      {open ? (
        <div id={panel} data-record-panel="" className="flex min-w-0 flex-col gap-3 pr-3 pb-3 pl-[38px]">
          {record.meta ? (
            <p dir="auto" className="-mt-2 text-left text-[12px] leading-4 wrap-anywhere text-muted-foreground">
              {record.meta}
            </p>
          ) : null}
          {record.fields.length ? (
            <FactList rows={record.fields.map(({ label, value, tone }) => ({ label, value: tone ? <span className={TONE_CLASS[tone]}>{value}</span> : value }))} className="pt-0.5" />
          ) : null}
          {record.body ? <div className={CARD_WORDS}>{renderBody(record.body)}</div> : null}
          {record.attachments.length ? (
            <RecordInset>
              {record.attachments.map(({ name, size, url }, index) => (
                <RecordInsetRow key={index} mark={<NodeIcon name={name} role="file" className="size-4" />} name={name} fact={size} href={url} />
              ))}
            </RecordInset>
          ) : null}
          {record.note ? (
            <p dir="auto" className="text-left text-sm/5 wrap-anywhere text-muted-foreground">
              {record.note}
            </p>
          ) : null}
          {onSave || actions?.onMakeTask || source.url || source.account ? (
            <ActionRow note={source.account ? `From ${source.plugin} · ${source.account}` : null}>
              {onSave ? (
                <Button size="sm" variant="outline" loading={actions?.saving} disabled={actions?.saving} onClick={onSave}>
                  Save to Files
                </Button>
              ) : null}
              {actions?.onMakeTask ? (
                <Button size="sm" variant="ghost" onClick={actions.onMakeTask}>
                  Make a task
                </Button>
              ) : null}
              {source.url ? <OpenInPlugin plugin={source.plugin} url={source.url} main={!actions} /> : null}
            </ActionRow>
          ) : null}
        </div>
      ) : null}
      {saved ? <SavedTo file={saved} justNow={!savedBefore} onOpen={actions?.onOpenSaved ?? undefined} /> : null}
    </div>
  );
}
