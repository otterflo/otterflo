import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { Markdown } from "@/lib/markdown";
import { Group, Specimen, ThemePanel, type GalleryTheme } from "@/routes/dev/gallery-kit";
import { openingHref } from "@/shell/open-item";
import { chatItemParts, itemPlugins } from "./chat-items";
import { type ChatItems, ChatItemsContext } from "./item-context";
import { ItemMentionSkeleton } from "./item-card";
import { itemUrls, itemsTree, NOW, seedForbiddenTask, seedItems, seedMissingTask, SLUG, TEAMS, WORKSPACE_ID } from "./fixtures";
import { RecordList } from "./records/record-list";
import { RecordRowSkeleton } from "./records/record-row";

/*
 * Development only (`/dev/chat-items`, registered only in dev builds): the chat component library
 * of records. Every kind as a closed row and open, hover, loading, not shared and written as is, a
 * range, a one-record answer (open by default), a mixed list, mentions in a sentence, and lists that
 * stay lists; light and dark side by side, or one of them with `?theme=`, as narrow as `?width=` says.
 * The records are Acme's made-up ones (./fixtures.ts). Nothing here reaches the API: they are in a
 * query cache of the gallery's own, and clicks only say where they would go.
 */

const ORIGIN = globalThis.location?.origin ?? "http://localhost";
const U = itemUrls(ORIGIN);
const PREFIXES = new Set(TEAMS.map((team) => team.key));

const lines = (...rows: string[]) => rows.join("\n");

const TASKS_CLOSED = lines(
  `- [MKT-2](${U["MKT-2"]})`,
  `- [MKT-11](${U["MKT-11"]})`,
  `- [MKT-4](${U["MKT-4"]})`,
  `- [MKT-3](${U["MKT-3"]})`,
  `- [MKT-5](${U["MKT-5"]})`,
  `- [MKT-6](${U["MKT-6"]})`,
  `- [MKT-7](${U["MKT-7"]}) – [MKT-10](${U["MKT-10"]})`,
  `- [MKT-12](${U["MKT-12"]})`,
  `- [MKT-13](${U["MKT-13"]})`,
);

const WORK_CLOSED = lines(
  `- [Spring launch](${U.project})`,
  `- [Social posts](${U.design})`,
  `- [Acme sensor](${U.cad})`,
  `- [Launch plan.md](${U.file})`,
  `- [hero-front.png](${U.image})`,
  `- [campaigns](${U.folder})`,
);

const OTHERS_CLOSED = lines(
  `- [Q4 renewals](${U.chat})`,
  `- [Weekly digest](${U.routine})`,
  `- [Prod database](${U.plugin})`,
  `- [hello@acme.example](${U.account})`,
  `- [public.contacts](${U.table})`,
);

/** One record with its note: an answer with one row, so it opens by default. */
const one = (url: string | undefined, note: string) => `- [record](${url}) ${note}`;

const OPEN_WORK: Array<[string, string]> = [
  ["Task in review", one(U["MKT-3"], "Three renders are ready. The optional front view was skipped. Look them over before they go into the flyer.")],
  ["Task whose run failed", one(U["MKT-4"], "It failed before it started. The retries replace it, so it can probably be canceled.")],
  ["Related tasks as one row", `- [MKT-7](${U["MKT-7"]}) – [MKT-10](${U["MKT-10"]}) Each checks the overview against one team's docs. Marketing's found 6 conflicts and 3 gaps.`],
  ["Project", one(U.project, "On track for the April 2 launch. The only thing waiting on you is the hero video brief.")],
  ["Design (CAD, PCB and canvas designs alike)", one(U.cad, "Rebuilt with the 2 mm wall. The overlap check passes with the board inside.")],
];

const OPEN_OTHERS: Array<[string, string]> = [
  ["File: a doc shows its first lines", one(U.file, "I added the launch-week schedule and moved the press list to its own section.")],
  ["Folder: what's inside", one(U.folder, "The renders are in here, next to the brand files.")],
  ["Chat: where it left off", one(U.chat, "Dana asked for the renewal note; nobody has picked it up yet.")],
  ["Routine: its last runs and the next one", one(U.routine, "It skipped nothing this month. One run failed on a timeout.")],
  ["Plugin: the account and what agents may do", one(U.plugin, "Reads run on their own; anything that changes data asks you first.")],
  ["Table: its first rows", one(U.table, "38 contacts at Acme haven't been emailed since August.")],
];

const NOT_SHARED = lines(`- [FIN-4 Budget](${U.forbidden})`, `- [MKT-404 Gone](${U.missing}) is gone, so it shows as written.`);

const MIXED = lines(
  "Here's what moved on the launch today:",
  "",
  `- [MKT-3](${U["MKT-3"]}) – The renders are in, and **preview.png** is refreshed.`,
  `- [Acme sensor](${U.cad}): rebuilt with the 2 mm wall.`,
  `- [campaigns](${U.folder}) holds the new pictures.`,
  `- [MKT-7](${U["MKT-7"]}) - [MKT-10](${U["MKT-10"]}) Swarm test: three of four are ready for review.`,
);

const ONE_RECORD = `I rebuilt it with the 2 mm wall:\n\n[Acme sensor](${U.cad})`;

const MENTIONS = lines(
  `I rebuilt [Acme sensor](${U.cad}) with the 2 mm wall and saved the renders to [campaigns](${U.folder}). [MKT-3](${U["MKT-3"]}) is ready for your review; the flyer copy is in [Launch plan.md](${U.file}) under [Spring launch](${U.project}).`,
  "",
  "Agents that don't link still get mentions: MKT-1 and `/Marketing/campaigns/Launch plan.md`.",
);

const STAYS_A_LIST = lines("A list with any other kind of item stays a list, with its records as mentions:", "", `- [MKT-2](${U["MKT-2"]}) is next.`, "- The press list moved.", `- See [Launch plan.md](${U.file}).`);

/** `?width=360`: every answer as narrow as a chat of that width leaves it. */
const width = Number(new URLSearchParams(globalThis.location?.search ?? "").get("width")) || null;

function Answer({ text }: { text: string }) {
  return (
    <div style={width ? { width } : undefined} className="max-w-full">
      <Markdown text={text} components={chatItemParts} rehypePlugins={itemPlugins({ origin: ORIGIN, slug: SLUG }, PREFIXES)} size="chat" />
    </div>
  );
}

function Board({ theme, opened }: { theme: GalleryTheme; opened: string | null }) {
  return (
    <div className="flex flex-col gap-8" data-shot={`chat-items-${theme}`}>
      <Group title="01 · Every kind, closed" note="A row for each: its icon and name, then what else matters in quiet words, the fact that counts last, and a person or a picture. Two lines where the chat is narrow.">
        <Specimen label="Tasks, by status">
          <Answer text={TASKS_CLOSED} />
        </Specimen>
        <Specimen label="Projects, designs, files and folders">
          <Answer text={WORK_CLOSED} />
        </Specimen>
        <Specimen label="Chats, routines, plugins and tables">
          <Answer text={OTHERS_CLOSED} />
        </Specimen>
      </Group>
      <Group title="02 · Open: tasks and work" note="The agent's note, a glance at the record, then where it leads.">
        {OPEN_WORK.map(([label, text]) => (
          <Specimen key={label} label={label}>
            <Answer text={text} />
          </Specimen>
        ))}
      </Group>
      <Group title="03 · Open: files, chats, connections" note="The same shape: the note, a glance at the thing itself, then where it leads.">
        {OPEN_OTHERS.map(([label, text]) => (
          <Specimen key={label} label={label}>
            <Answer text={text} />
          </Specimen>
        ))}
      </Group>
      <Group title="04 · States and inline mentions" note="Under the pointer a row lights up, and an arrow that goes straight to the record takes the person's place.">
        <Specimen label="Hover (pinned here)">
          <div className="[&_[data-record-kind]>div:first-child]:[--row:var(--accent)] [&_[data-record-lane]]:opacity-0 [&_span:has(>[data-record-go])]:opacity-100">
            <Answer text={lines(`- [MKT-2](${U["MKT-2"]})`, `- [MKT-11](${U["MKT-11"]})`)} />
          </div>
        </Specimen>
        <Specimen label="Loading">
          <RecordList stateKey={null}>
            <RecordRowSkeleton />
            <RecordRowSkeleton />
          </RecordList>
        </Specimen>
        <Specimen label="Not shared with you, and gone">
          <Answer text={NOT_SHARED} />
        </Specimen>
        <Specimen label="Records inside a sentence: icon and name, no box">
          <Answer text={MENTIONS} />
          <p className="text-sm leading-5">
            While one loads: <ItemMentionSkeleton />.
          </p>
        </Specimen>
        <Specimen label="A one-record answer opens by default">
          <Answer text={ONE_RECORD} />
        </Specimen>
        <Specimen label="A mixed list card">
          <Answer text={MIXED} />
        </Specimen>
        <Specimen label="A list with other items stays a list">
          <Answer text={STAYS_A_LIST} />
        </Specimen>
      </Group>
      <p className="text-xs text-muted-foreground">{opened ? `Last click opens ${opened}` : "Click a record's arrow or button: this line says where it opens."}</p>
    </div>
  );
}

function Provide({ children, onGo }: { children: ReactNode; onGo: (path: string) => void }) {
  const items = useMemo<ChatItems>(
    () => ({
      workspaceId: WORKSPACE_ID,
      place: { origin: ORIGIN, slug: SLUG },
      chatId: null,
      open: (opening) => onGo(openingHref(SLUG, opening)),
      now: NOW,
      tree: itemsTree(),
    }),
    [onGo],
  );
  return <ChatItemsContext value={items}>{children}</ChatItemsContext>;
}

export function ChatItemsGallery() {
  const [client] = useState(() => {
    // The gallery's own cache, never stale, so nothing asks the API.
    const made = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
    seedItems(made);
    seedMissingTask(made, "MKT-404");
    seedForbiddenTask(made, "FIN-4");
    return made;
  });
  const [opened, setOpened] = useState<string | null>(null);
  // `?theme=light` or `?theme=dark` shows one panel, for a screenshot of each.
  const only = new URLSearchParams(globalThis.location?.search ?? "").get("theme");
  const themes: GalleryTheme[] = only === "light" || only === "dark" ? [only] : ["light", "dark"];
  return (
    <QueryClientProvider client={client}>
      <Provide onGo={setOpened}>
        <div className={cn("min-h-svh px-8 py-8", themes.length > 1 ? "bg-muted/40" : [themes[0], "bg-muted text-foreground"])}>
          <div className={cn("mx-auto flex flex-col gap-4", themes.length > 1 ? "max-w-[1560px]" : "max-w-[780px]")}>
            <h1 className="text-lg font-semibold">Chat component library</h1>
            <div className={cn("grid gap-4", themes.length > 1 && "grid-cols-2")}>
              {themes.map((theme) => (
                <ThemePanel key={theme} theme={theme}>
                  <Board theme={theme} opened={opened} />
                </ThemePanel>
              ))}
            </div>
          </div>
        </div>
      </Provide>
    </QueryClientProvider>
  );
}
