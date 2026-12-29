import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { cn } from "@otterflo/ui/lib/utils";
import { writeStored } from "@/lib/local-storage";
import { Markdown } from "@/lib/markdown";
import { Group, ThemePanel, type GalleryTheme } from "@/routes/dev/gallery-kit";
import { CAMPAIGN_RECORDS, DEAL_RECORD, emailRecord, INVALID_BLOCKS, manyRows, recordFence, RFI_RECORDS, TICKET_RECORDS } from "./fixtures";
import { RecordComing } from "./record-bits";
import { RecordActionsContext, type RecordActions } from "./record-actions";
import { RecordBlock } from "./record-block";
import { parseRecord } from "./record-parse";
import { recordParts } from "./record-parts";
import { RECORD_STATE_PREFIX, recordStateKey } from "./record-state";

/*
 * Development only (`/dev/plugin-records`, registered only in dev builds): records an agent read
 * from a plugin, as chat answers show them: an email open, a deal with its fields, tables with few and
 * with many columns, a saved record, one that is still being written, and blocks that aren't records.
 * Light and dark side by side, or one of them with `?theme=`, as narrow as `?width=` says. Save and Make
 * tasks here are the gallery's own: nothing reaches the API, and Reset forgets what was saved.
 */

const WORKSPACE = "gallery";
const NOW = new Date();
const EMAIL = emailRecord(NOW);
const EMAIL_BLOCK = recordFence(EMAIL);

const ANSWER_EMAIL = `Dana replied this morning:\n\n${EMAIL_BLOCK}\n\nShe wants annual billing and 15 more seats.`;
const ANSWER_DEAL = recordFence(DEAL_RECORD);
const RFI_TEXT = JSON.stringify(RFI_RECORDS, null, 1);
const RFI_SET = parseRecord(RFI_TEXT)!;
const ANSWER_MANY = recordFence(manyRows(62));
const ANSWER_WIDE = recordFence(CAMPAIGN_RECORDS);
const ANSWER_LONG = recordFence(TICKET_RECORDS);
const ANSWER_INVALID = `A block cut off mid-way, and one without a plugin, stay code:\n\n${INVALID_BLOCKS.notJson}\n\n${INVALID_BLOCKS.noPlugin}`;

/** Each specimen keeps its own saved state, per theme: its chat id in the key. */
const chatOf = (theme: GalleryTheme, specimen: string) => `${theme}-${specimen}`;

function seedSaved() {
  for (const theme of ["light", "dark"] as const) {
    writeStored(recordStateKey({ workspaceId: WORKSPACE, chatId: chatOf(theme, "saved") }, JSON.stringify(EMAIL, null, 1)), {
      file: { nodeId: "n-saved", path: "Private/renewal-terms-for-next-year.md" },
    });
  }
}

function forgetAll() {
  try {
    const keys = Object.keys(globalThis.localStorage ?? {}).filter((key) => key.startsWith(`${RECORD_STATE_PREFIX}.${WORKSPACE}.`));
    for (const key of keys) globalThis.localStorage.removeItem(key);
  } catch {
    // Storage off: nothing kept.
  }
}

function Actions({ chatId, onSay, children }: { chatId: string; onSay: (line: string) => void; children: ReactNode }) {
  const actions = useMemo<RecordActions>(
    () => ({
      scope: { workspaceId: WORKSPACE, chatId },
      saveFile: ({ name }) => new Promise((resolve) => setTimeout(() => resolve({ nodeId: `n-${name}`, path: `Private/${name}` }), 500)),
      openFile: (file) => onSay(`Opens ${file.path}`),
      makeTask: (draft) => onSay(`New task dialog: “${draft.title}”, ${draft.description.length} characters of description`),
      makeTasks: {
        team: "Operations",
        run: (drafts) => new Promise((resolve) => setTimeout(() => resolve(drafts.map((_, index) => `OPS-${41 + index}`)), 500)),
      },
      taskLink: (key) => ({ href: `#${key}`, onOpen: () => onSay(`Opens ${key}`) }),
    }),
    [chatId, onSay],
  );
  return <RecordActionsContext value={actions}>{children}</RecordActionsContext>;
}

function Answer({ text }: { text: string }) {
  return <Markdown text={text} components={recordParts} size="chat" />;
}

/** `?width=360`: every card as narrow as a chat of that width leaves it. */
const width = Number(new URLSearchParams(globalThis.location?.search ?? "").get("width")) || null;

function Board({ theme, onSay }: { theme: GalleryTheme; onSay: (line: string) => void }) {
  return (
    <div className="flex max-w-[720px] flex-col gap-8" style={width ? { width } : undefined} data-shot={`plugin-records-${theme}`}>
      <Group title="An email" note="Open by default: its row, the To and Cc line, the body, the attachment and the actions.">
        <Actions chatId={chatOf(theme, "email")} onSay={onSay}>
          <Answer text={ANSWER_EMAIL} />
        </Actions>
      </Group>
      <Group title="A deal from the CRM" note="Every field with its name, one that stands out, the amount in the row and the agent's note.">
        <Actions chatId={chatOf(theme, "deal")} onSay={onSay}>
          <Answer text={ANSWER_DEAL} />
        </Actions>
      </Group>
      <Group title="Many records" note="A table of the fields asked about, a list where the chat is narrow; the first row open with its full text.">
        <Actions chatId={chatOf(theme, "many")} onSay={onSay}>
          <RecordBlock record={RFI_SET} text={RFI_TEXT} openRows={[0]} renderBody={(body) => <Markdown text={body} size="chat" />} />
        </Actions>
      </Group>
      <Group title="More than 50 rows" note="The first 50, then Show 12 more.">
        <Actions chatId={chatOf(theme, "more")} onSay={onSay}>
          <Answer text={ANSWER_MANY} />
        </Actions>
      </Group>
      <Group title="Eight columns" note="A table as soon as there is room for every column.">
        <Actions chatId={chatOf(theme, "wide")} onSay={onSay}>
          <Answer text={ANSWER_WIDE} />
        </Actions>
      </Group>
      <Group title="Long cells" note="Cut after three lines until the row is open. An empty cell leaves no trace in the list.">
        <Actions chatId={chatOf(theme, "long")} onSay={onSay}>
          <Answer text={ANSWER_LONG} />
        </Actions>
      </Group>
      <Group title="Still being written" note="The card's place, until all of its record is there.">
        <RecordComing />
      </Group>
      <Group title="After Save" note="The card closes like a workspace record, and a line says where it went and opens it.">
        <Actions chatId={chatOf(theme, "saved")} onSay={onSay}>
          <Answer text={EMAIL_BLOCK} />
        </Actions>
      </Group>
      <Group title="Not records" note="Invalid JSON, or no plugin: a normal code block.">
        <Answer text={ANSWER_INVALID} />
      </Group>
    </div>
  );
}

export function PluginRecordsGallery() {
  const [said, setSaid] = useState<string | null>(null);
  const [round, setRound] = useState(() => {
    seedSaved();
    return 0;
  });
  // `?theme=light` or `?theme=dark` shows one panel, for a screenshot of each.
  const only = new URLSearchParams(globalThis.location?.search ?? "").get("theme");
  const themes: GalleryTheme[] = only === "light" || only === "dark" ? [only] : ["light", "dark"];
  return (
    <div className={cn("min-h-svh px-8 py-8", themes.length > 1 ? "bg-muted/40" : [themes[0], "bg-muted text-foreground"])}>
      <div className={cn("mx-auto flex flex-col gap-4", themes.length > 1 ? "max-w-[1600px]" : "max-w-[800px]")}>
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-semibold">Records from plugins</h1>
          <span className="flex-1 text-xs text-muted-foreground">{said ?? "Save, Make a task or Make tasks: this line says what happens."}</span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              forgetAll();
              seedSaved();
              setRound((value) => value + 1);
            }}
          >
            Reset
          </Button>
        </div>
        <div key={round} className={cn("grid gap-4", themes.length > 1 && "grid-cols-2")}>
          {themes.map((theme) => (
            <ThemePanel key={theme} theme={theme}>
              <Board theme={theme} onSay={setSaid} />
            </ThemePanel>
          ))}
        </div>
      </div>
    </div>
  );
}
