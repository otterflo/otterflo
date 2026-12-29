import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import type { FilesEntry } from "../change-entries";
import { changeEntries } from "../change-entries";
import { joinPages } from "../history-answer";
import type { Pictured } from "../picture-of";
import * as drawings from "../change-drawings";
import type { ChangeReader, Drawn } from "../read-change";
import { changeLookQuery, pictureOfRead, readLook, useChangePicture, useEntryPicture, type ChangeLook, type LookRead } from "../use-change-picture";
import { toSeeOf, type ToSee } from "../what-to-see";
import { alex, FakeLog, riley } from "./fake-log";

const tree = { state: new FakeLog().tree() };
const session = { storage: {}, tree: { getState: () => tree.state } };
vi.mock("@/lib/storage/workspace-storage", async (original) => ({ ...(await original<object>()), useWorkspaceStorage: () => session }));

const active = { me: { user: { id: alex.userId, name: alex.name } }, workspace: { id: "w1" } } as unknown as ActiveWorkspace;

/** What a hook gives when it is first drawn, with what was read before. */
function first<T>(hook: () => T, known: Array<[what: ToSee, read: LookRead, only?: "words"]> = []): T {
  const client = new QueryClient();
  for (const [what, read, only] of known) client.setQueryData(changeLookQuery("w1", what, { only }, () => new Promise<ChangeReader>(() => {})).queryKey, read);
  let result: T | undefined;
  const Page = () => {
    result = hook();
    return null;
  };
  renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(ActiveWorkspaceContext, { value: active }, createElement(Page))));
  return result!;
}

const page: Pictured = { nodeId: "plan", path: "/Marketing/plan.md", kind: "changed", from: 1, to: 2 };
const image: Pictured = { ...page, nodeId: "hero", path: "/Marketing/hero.png" };
const thing = (change: Pictured): ToSee => ({ kind: "thing", seen: { changes: [change] } });
const read = (more: Partial<LookRead>): LookRead => ({ picture: null, drawn: null, drawings: null, title: null, changed: null, ...more });
const words = { kind: "words", parts: [{ text: "Friday", mark: "removed" }, { text: "Monday", mark: "added" }] } as const;

describe("the picture of a change", () => {
  it("is nothing before it is read, or an empty box where there will surely be one", () => {
    expect(first(() => useChangePicture({ changes: [page] }))).toMatchObject({ picture: null, title: null, changed: null, isLoading: true });
    expect(first(() => useChangePicture({ changes: [image] }))).toMatchObject({ picture: { kind: "pair", height: 124 }, isLoading: true });
    expect(first(() => useChangePicture(null))).toMatchObject({ picture: null, isLoading: false });
  });

  it("is there at once when it was read before", () => {
    const look = first(() => useChangePicture({ changes: [page] }), [[thing(page), read({ picture: words, title: "Launch plan" })]]);
    expect(look).toMatchObject({ picture: words, title: "Launch plan", isLoading: false });
    // One that was read for its words only has no picture yet.
    expect(first(() => useChangePicture({ changes: [page] }), [[thing(page), read({ title: "Launch plan" }), "words"]])).toMatchObject({ picture: null, title: null, isLoading: true });
  });

  it("stays away when there is nothing small to see", () => {
    expect(first(() => useChangePicture({ changes: [image] }), [[thing(image), read({ changed: "New version" })]])).toMatchObject({ picture: null, changed: "New version", isLoading: false });
  });
});

describe("what is drawn", () => {
  const isDrawn = (node: ReactNode) => isValidElement(node);
  const board = { html: "<div data-artboard></div>", width: 400, height: 300, name: "Home" };
  const drawnOf = (drawn: Drawn) => {
    const picture = pictureOfRead({ picture: null, drawn, drawings }, null);
    if (picture?.kind !== "pair") throw new Error("not a pair");
    return picture;
  };

  it("has both halves, and says how many others there are", () => {
    const picture = drawnOf({ kind: "images", isNew: false, before: new Blob(["a"]), after: new Blob(["b"]), more: 2 });
    expect([isDrawn(picture.before), isDrawn(picture.after), picture.height, picture.labels, picture.more]).toEqual([true, true, 124, undefined, 2]);
  });

  it("is one that says New where there was nothing before", () => {
    const picture = drawnOf({ kind: "boards", isNew: true, before: null, after: board, oids: [], css: "", images: new Map(), more: 0 });
    expect([picture.before, isDrawn(picture.after), picture.height, picture.labels, picture.more]).toEqual([null, true, 164, ["Before", "New"], undefined]);
  });

  it("doesn't say New where the old one just can't be shown", () => {
    const picture = drawnOf({ kind: "images", isNew: false, before: null, after: new Blob(["b"]), more: 0 });
    expect([picture.before, picture.height, picture.labels]).toEqual([null, 124, undefined]);
  });
});

describe("what draws it", () => {
  const hero = new Blob(["hero"], { type: "image/png" });
  const reader = { size: async () => hero.size, blob: async () => hero } as unknown as ChangeReader;
  const readIt = () => readLook(thing(image), async () => reader, {});

  it("comes with the reading, so nothing is fetched while a page draws", async () => {
    const look = await readIt();
    expect(look.drawn).not.toBeNull();
    const picture = pictureOfRead(look, thing(image));
    expect(picture?.kind === "pair" && isValidElement(picture.after) && picture.after.type).toBe(drawings.ImageHalf);
  });

  it("is asked for again when it couldn't be fetched, and until then only the picture is missing", async () => {
    vi.resetModules();
    vi.doMock("../change-drawings", () => {
      throw new Error("offline");
    });
    const without = await readIt();
    vi.doUnmock("../change-drawings");
    expect(without.changed).toBe((await readIt()).changed);
    expect(without.changed).not.toBeNull();
    expect(pictureOfRead(without, thing(image))).toBeNull();

    const client = new QueryClient();
    const query = changeLookQuery("w1", thing(image), {}, async () => reader);
    const isAskedAgain = (look: LookRead) => {
      client.setQueryData(query.queryKey, look);
      return new QueryObserver(client, query).getCurrentResult().isStale;
    };
    expect([isAskedAgain(without), isAskedAgain(await readIt()), isAskedAgain(read({ picture: words }))]).toEqual([true, false, false]);
  });
});

describe("a line of a list", () => {
  const line = (log: FakeLog) => {
    tree.state = log.tree();
    return changeEntries(joinPages(log.history()), { tree: tree.state, me: alex.userId })[0]!.entries[0] as FilesEntry;
  };
  const shown = (entry: FilesEntry, given?: Partial<LookRead>) => first(() => useEntryPicture(entry), given ? [[toSeeOf(entry, tree.state)!, read(given)]] : []);
  const said = ({ words: { title, facts } }: ReturnType<typeof shown>) => [title, ...facts];

  it("is called by its file until its title is read, and then says the file's name under it", () => {
    const entry = line(new FakeLog().had("plan", "Marketing", "plan.md").save(riley, "plan"));
    expect(said(shown(entry))).toEqual(["plan.md", "Changed"]);
    expect(said(shown(entry, { title: "Launch plan", picture: words }))).toEqual(["Launch plan", "plan.md"]);
    expect(shown(entry, { title: "Launch plan", picture: words }).picture).toEqual(words);
  });

  it("says what changed where its title is the file's name", () => {
    const entry = line(new FakeLog().had("people", "Marketing", "people.csv").save(riley, "people"));
    expect(said(shown(entry, { changed: "2 rows added" }))).toEqual(["people.csv", "2 rows added"]);
  });

  it("has all it will ever have at once when there is nothing to read", () => {
    const entry = line(new FakeLog().had("plan", "Marketing", "plan.md").remove(riley, "plan"));
    const look: ChangeLook = shown(entry);
    expect(look).toMatchObject({ picture: null, isLoading: false });
    expect(said(shown(entry))).toEqual(["plan.md", "Deleted"]);
  });
});
