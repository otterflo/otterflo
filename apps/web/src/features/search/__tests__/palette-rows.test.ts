import { describe, expect, it, vi } from "vitest";
import { NO_FILTERS, paletteGroups, tellApart, type CommandEntry, type CommandGroupResult } from "@/shell/commands";
import type { SearchKind, SearchResult } from "../api";
import { searchQueryString } from "../api";
import {
  askEntry,
  askRow,
  asksOnItsOwn,
  emptyLine,
  previewShows,
  remembersQuery,
  resultEntryId,
  stillFits,
  titleRanges,
  withKind,
  withTeam,
} from "../palette-rows";
import { queryWords } from "../search-state";

function result(kind: SearchKind, overrides: Partial<SearchResult> = {}): SearchResult {
  return {
    kind,
    title: "Churn model",
    path: kind === "chat" ? null : "/Marketing/Churn model.md",
    nodeId: kind === "chat" ? null : "node-1",
    taskId: null,
    chatId: kind === "chat" ? "chat-1" : null,
    messageId: null,
    commentId: null,
    teamId: null,
    status: null,
    matchedIn: "content",
    snippet: [],
    updatedAt: "2026-11-20T10:00:00.000Z",
    ...overrides,
  };
}

const row = (id: string, extra: Partial<CommandEntry> = {}): CommandEntry => ({ id, label: id, run: () => undefined, ...extra });
const group = (heading: string, ...ids: string[]): CommandGroupResult => ({ heading, entries: ids.map((id) => row(id)) });
const shown = (groups: CommandGroupResult[]) => groups.map((each) => `${each.heading}: ${each.entries.map((entry) => entry.id).join(", ")}`);

describe("the palette's rows, with search in it", () => {
  const sources = [[group("Files", "file:a"), group("Actions", "new-file")], [group("Chats")], [group("Go to", "go:inbox")]];
  const results = [group("Files", "file:a", "file:b"), group("Chats", "chat:c"), group("Tasks", "task:MKT-1")];

  it("joins results to the palette's own groups, a row listed already keeping its first place", () => {
    expect(shown(paletteGroups({ leading: [group("", "search:ask")], sources, results, filters: NO_FILTERS }))).toEqual([
      ": search:ask",
      "Files: file:a, file:b",
      "Actions: new-file",
      // An empty group keeps its place: results land where the palette's own chats would be.
      "Chats: chat:c",
      "Go to: go:inbox",
      "Tasks: task:MKT-1",
    ]);
  });

  it("shows only search's rows with a filter chip on, as the API narrowed them", () => {
    expect(shown(paletteGroups({ leading: [], sources, results: [group("Tasks", "task:MKT-1")], filters: { kind: "task", team: null } }))).toEqual(["Tasks: task:MKT-1"]);
    expect(shown(paletteGroups({ leading: [], sources, results: [group("Files", "file:b")], filters: { kind: null, team: "team-1" } }))).toEqual(["Files: file:b"]);
  });

  it("gives a result the id the palette's own row for it has, so it's listed once", () => {
    expect(resultEntryId(result("file"))).toBe("file:node-1");
    expect(resultEntryId(result("chat"))).toBe("chat:chat-1");
    expect(resultEntryId(result("task", { taskId: "MKT-12" }))).toBe("task:MKT-12");
    // A task file without an ID is its file.
    expect(resultEntryId(result("task"))).toBe("file:node-1");
  });

  it("marks the title's words that start with the query's", () => {
    expect(titleRanges("Churn model.md", queryWords("chu mod"))).toEqual([
      [0, 5],
      [6, 11],
    ]);
  });

  it("lists an offer to ask an agent after the chats that were found", () => {
    const offer: CommandGroupResult = { heading: "Chats", entries: [row("chat:recent"), row("ask-agent", { offer: true })] };
    expect(shown(paletteGroups({ leading: [], sources: [[offer]], results: [group("Chats", "chat:c")], filters: NO_FILTERS }))).toEqual(["Chats: chat:recent, chat:c, ask-agent"]);
  });

  it("keeps a result of the words typed before only while one of today's words begins one of its own", () => {
    const words = queryWords("churn");
    expect(stillFits(result("file"), words)).toBe(true);
    expect(stillFits(result("file", { title: "Q4 plan", path: "/Marketing/Churn/q4-plan.md" }), words)).toBe(true);
    expect(stillFits(result("chat", { title: "Numbers", snippet: [{ text: "why did " }, { text: "churn", hit: true }] }), words)).toBe(true);
    expect(stillFits(result("task", { title: "Backfill", path: "/Marketing/tasks/MKT-12.md", taskId: "MKT-12" }), queryWords("mkt"))).toBe(true);
    // Found for "plan" a moment ago, and "churn" is typed now.
    expect(stillFits(result("file", { title: "plan.md", path: "/Marketing/plan.md" }), words)).toBe(false);
    expect(stillFits(result("file", { title: "unchurned.md", path: "/Marketing/unchurned.md" }), words)).toBe(false);
  });
});

describe("two rows that read the same", () => {
  const at = (name: string, path: string) => ({ place: { name, path } });

  it("say the whole way to them, where the folder's name isn't enough", () => {
    const [files] = tellApart([
      {
        heading: "Files",
        entries: [
          row("file:a", { label: "notes.md", ...at("Marketing", "Marketing / Launch") }),
          row("file:b", { label: "Notes.md", ...at("Marketing", "Marketing / Pricing") }),
          row("file:c", { label: "notes.md", ...at("Sales", "Sales / Calls") }),
          row("file:d", { label: "plan.md", ...at("Marketing", "Marketing / Launch") }),
        ],
      },
    ]);
    expect(files!.entries.map((entry) => entry.place?.name)).toEqual(["Marketing / Launch", "Marketing / Pricing", "Sales", "Marketing"]);
  });

  it("stay as they are in different groups, and where nobody knows the way", () => {
    const groups = [
      { heading: "Files", entries: [row("file:a", { label: "Launch", ...at("Marketing", "Marketing / Launch") })] },
      { heading: "Tasks", entries: [row("task:a", { label: "Launch", place: { name: "Marketing" } }), row("task:b", { label: "Launch", place: { name: "Marketing" } })] },
    ];
    expect(tellApart(groups)).toEqual(groups);
  });
});

describe("the filter chips", () => {
  it("pick one kind at a time; picking the one that's on goes back to everything", () => {
    expect(withKind(NO_FILTERS, "file")).toEqual({ kind: "file", team: null });
    expect(withKind({ kind: "file", team: null }, "task")).toEqual({ kind: "task", team: null });
    expect(withKind({ kind: "task", team: null }, "task")).toEqual(NO_FILTERS);
    expect(withKind({ kind: "task", team: "team-1" }, null)).toEqual({ kind: null, team: "team-1" });
  });

  it("leave a teamspace out of chats: no chat is in one", () => {
    expect(withKind({ kind: null, team: "team-1" }, "chat")).toEqual({ kind: "chat", team: null });
    expect(withTeam({ kind: "chat", team: null }, "team-1")).toEqual({ kind: null, team: "team-1" });
    expect(withTeam({ kind: "file", team: "team-1" }, null)).toEqual({ kind: "file", team: null });
  });

  it("narrow what the API is asked for", () => {
    const filters = withTeam(withKind(NO_FILTERS, "task"), "team-1");
    expect(searchQueryString({ q: "churn", kind: filters.kind as SearchKind, team: filters.team ?? undefined })).toBe("q=churn&kind=task&team=team-1");
  });

  it("say what matched nothing, and where", () => {
    expect(emptyLine("churn", "task", "Marketing")).toBe("No tasks in Marketing match “churn”");
    expect(emptyLine("churn", null, null)).toBe("No files, tasks or chats match “churn”. Private files are found by their name only.");
    expect(emptyLine("", "file", "Marketing")).toBe("Type to search files in Marketing");
    expect(emptyLine("!!", null, null)).toMatch(/^Type a word or a number/);
  });
});

describe("the answer", () => {
  it("is asked on its own once typing rests on a question, once per question", () => {
    expect(asksOnItsOwn("why did churn rise in March?", null)).toBe(true);
    expect(asksOnItsOwn("how do we price annual plans", null)).toBe(true);
    expect(asksOnItsOwn("churn model", null)).toBe(false);
    expect(asksOnItsOwn("why did churn rise in March?", "why did churn rise in March?")).toBe(false);
    expect(asksOnItsOwn("   ", null)).toBe(false);
  });

  it("has an Ask row at the top for any query, with ⇧↵, that runs in place", () => {
    const ask = vi.fn();
    const entry = askEntry("churn model", null, ask)!;
    expect(entry).toMatchObject({ id: "search:ask", label: "Ask Otterflo about churn model", shortcut: "shift+enter", keepOpen: true, offer: true });
    entry.run({ altKey: false, metaKey: false, ctrlKey: false, shiftKey: true });
    expect(ask).toHaveBeenCalledWith("churn model");
  });

  it("says a question as one, and shows what was typed in semibold", () => {
    const typed = (query: string) => {
      const { label, highlight } = askEntry(query, null, () => undefined)!;
      return [label, highlight!.map(([from, to]) => label.slice(from, to))];
    };
    expect(typed(" churn model ")).toEqual(["Ask Otterflo about churn model", ["churn model"]]);
    expect(typed("why did churn rise?")).toEqual(["Ask Otterflo: why did churn rise?", ["why did churn rise?"]]);
  });

  it("leaves ↵ to the first result unless the query reads like a question", () => {
    expect(askRow("churn model", null)?.passive).toBe(true);
    expect(askRow("why did churn rise?", null)?.passive).toBe(false);
  });

  it("drops the Ask row while the answer showing is for the query, and for what can't be searched", () => {
    expect(askRow("why did churn rise?", "why did churn rise?")).toBeNull();
    expect(askRow("why did churn rise in May?", "why did churn rise?")).not.toBeNull();
    expect(askRow("", null)).toBeNull();
    expect(askRow("?!", null)).toBeNull();
  });
});

describe("the preview", () => {
  it("shows beside the rows in a wide window, once something is typed and it's wanted", () => {
    expect(previewShows({ wide: true, query: "churn", wanted: true })).toBe(true);
    expect(previewShows({ wide: false, query: "churn", wanted: true })).toBe(false);
    expect(previewShows({ wide: true, query: " ", wanted: true })).toBe(false);
    expect(previewShows({ wide: true, query: "churn", wanted: false })).toBe(false);
  });
});

describe("recent searches", () => {
  it("keep the query when a row opened something, not for an action or a row that runs in place", () => {
    expect(remembersQuery(row("file:a", { opens: { kind: "node", node: { id: "a" } } }), "churn")).toBe(true);
    expect(remembersQuery(row("theme"), "dark")).toBe(false);
    expect(remembersQuery(row("search:ask", { keepOpen: true, opens: { kind: "chat", chat: { id: "c" } } }), "churn")).toBe(false);
    expect(remembersQuery(row("file:a", { opens: { kind: "node", node: { id: "a" } } }), "  ")).toBe(false);
  });
});
