import { createElement, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import type { ColorIconName } from "@otterflo/ui/lib/color-icons";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { fullTree, node, sampleNodes } from "@/test/fixtures";
import type { BoxAbout } from "../box-about";
import { Composer } from "../composer";
import type { DictationControlProps } from "../dictation/dictation-control";
import { draftsOf } from "../drafts";
import type { DeliveryMode } from "../run-messages";
import { type ChatUpload, MAX_ATTACHMENTS } from "../uploads";
import type { ChatComposerOptions } from "../use-chat-composer";
import { boxIn, freshDevice, HOME, later, LAUNCH, MARKETING, people, pickRow, server, workspace } from "./box-fixtures";
import { chat, hookValue, loaded, markup, message, SAM, working, type Scene } from "./open-chat-fixtures";

/*
 * The message box as it is drawn (server-side, no browser), from what ./use-chat-composer.ts hands
 * it: its parts and their order, what stands above the words, what the line under them says, and the
 * round button's three faces; and what its keys, a paste and the microphone do in it. Whether the
 * microphone shows depends on the browser, so it isn't here.
 */

const network = vi.hoisted(() => ({ online: true }));
vi.mock("@/lib/online", () => ({ isOnline: () => network.online, useOnline: () => network.online, onConnectionChange: () => () => undefined }));

/** The sample files, one in Alex's Private folder, and a design. */
const PRIVATE = "3f0c8a52-6d1e-8a8e-9a3c-2a9e7f1b0c11";
const tree = loadTree(
  emptyTree,
  fullTree([
    ...sampleNodes(),
    node({ id: PRIVATE, name: "Private", kind: "folder" }),
    node({ id: "salary", name: "salary.csv", parentId: PRIVATE, rootId: PRIVATE, path: "/Private/salary.csv" }),
    node({ id: "poster", name: "Poster", kind: "folder", path: "/Marketing/Poster" }),
    node({ id: "poster-json", name: "design.json", parentId: "poster", path: "/Marketing/Poster/design.json" }),
  ]),
);
vi.mock("@/lib/storage/workspace-storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage/workspace-storage")>()),
  useTreeState: () => tree,
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => () => undefined,
}));

/** What the box last drawn gave the microphone. */
const mic = vi.hoisted(() => ({ props: null as DictationControlProps | null }));
vi.mock("../dictation/dictation-control", async (original) => ({
  ...(await original<typeof import("../dictation/dictation-control")>()),
  DictationControl: (props: DictationControlProps) => {
    mic.props = props;
    return null;
  },
}));

beforeEach(freshDevice);
afterEach(() => {
  network.online = true;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const drawn = (at: Scene, chatId: string | null, options: Partial<ChatComposerOptions> = {}) => markup(at, createElement(Composer, boxIn(at, chatId, options).box.composer));
/** The box's buttons, by name, in their order. */
const buttons = (html: string) => [...html.matchAll(/<button[^>]*aria-label="([^"]*)"/g)].map(([, name]) => name);
/** One button's tag. */
const button = (html: string, name: string) => new RegExp(`<button[^>]*aria-label="${name}"[^>]*>`).exec(html)?.[0] ?? "";
const isOff = (html: string, name: string) => button(html, name).includes(' disabled=""');
const field = (html: string) => /<textarea[^>]*>([^<]*)/.exec(html)!;
/** What the lines above and under the words say. */
const says = (html: string) => [...html.matchAll(/<p role="(?:status|note)"[^>]*>(.*?)<\/p>/g)].map(([, inside]) => inside!.replace(/<svg.*?<\/svg>/g, "").replaceAll("&#x27;", "'")).filter(Boolean);

const upload = (change: Partial<ChatUpload> = {}): ChatUpload => ({ key: "up-1", name: "screen.png", size: 1200, type: "image/png", preview: null, status: "uploading", progress: 0.4, nodeId: null, error: null, ...change });

describe("the message box", () => {
  it("has its parts in their order, with nothing to send yet", () => {
    const html = drawn(workspace(), null, HOME);
    expect(buttons(html)).toEqual(["Add files and more, runs on Otterflo cloud, ready", "Works in all folders", "Mode: Auto", "Model: Claude Sonnet 5.5, effort Medium", "Effort: Medium", "Send"]);
    expect(field(html)[0]).toContain('placeholder="What do you want to get done?"');
    expect(isOff(html, "Send")).toBe(true);
    // The model by its name alone: no logo in the box.
    expect(html).toContain(">Sonnet 5.5<");
    expect(html).not.toContain("<img");
    expect(says(html)).toEqual([]);
  });

  it("shows what is written there, in this chat and no other, and can send it", () => {
    const at = workspace();
    loaded(at, chat(at), []);
    draftsOf(at.workspaceId).write("chat-1", "Make the title shorter");
    const html = drawn(at, "chat-1");
    expect(field(html)[1]).toBe("Make the title shorter");
    expect(isOff(html, "Send")).toBe(false);
    expect(field(drawn(at, null))[1]).toBe("");
  });

  it("shows the picks its message goes with", () => {
    const at = workspace();
    const { composer } = boxIn(at, null, HOME).box;
    composer.mode!.onChange("plan_first");
    composer.effort!.onChange("max");
    composer.focus!.onChange(LAUNCH);
    composer.myFiles!.onChange(true);
    expect(buttons(drawn(at, null, HOME))).toEqual([
      "Add files and more, runs on Otterflo cloud, ready, using your Private files",
      "Works in Launch",
      "Mode: Plan first",
      "Model: Claude Sonnet 5.5, effort Max",
      "Effort: Max",
      "Send",
    ]);
    // An agent with a plan of its own has no effort to pick.
    pickRow(boxIn(at, null, HOME).box, "codex");
    expect(buttons(drawn(at, null, HOME)).filter((name) => /Agent|Model|Effort/.test(name!))).toEqual(["Agent: Codex"]);
  });

  it("puts what the message is about first, then the files, each with a way to take it off", () => {
    const at = workspace();
    const drafts = draftsOf(at.workspaceId);
    loaded(at, chat(at), []);
    drafts.addFiles("chat-1", [{ id: "plan" }, { id: "brief" }, { id: "not-loaded", name: "budget.csv" }]);
    drafts.addUploads("chat-1", [upload(), upload({ key: "up-2", name: "film.mov", type: "video/quicktime", status: "failed", error: "Files can be up to 100 MB" })]);
    const html = drawn(at, "chat-1", { about: { about: { kind: "node", id: "brief", label: "brief.md" }, clear: () => undefined } });
    // The thing it is about isn't there a second time among the files.
    expect(buttons(html).slice(0, 5)).toEqual(["Remove brief.md", "Remove plan.md", "Remove budget.csv", "Remove screen.png", "Remove film.mov"]);
    expect(html).toContain(">About<");
    expect(html).toContain(">40%<");
    expect(html).toContain(">Failed<");
    expect(html).toContain(">Files can be up to 100 MB<");
  });

  it("draws the icon of the thing itself, also when its page gives none", () => {
    const at = workspace({ messageFields: ["about"] });
    loaded(at, chat(at), []);
    /** What the drawing on the chip is made of; null without one. */
    const icon = (about: BoxAbout) => /data-about="[^"]*"[^>]*>(?:<span aria-hidden="true"[^>]*><svg[^>]*>(.*?)<\/svg>)?/.exec(drawn(at, "chat-1", { about: { about, clear: () => undefined } }))![1] ?? null;
    const shapes = (element: ReactElement) => /<svg[^>]*>(.*?)<\/svg>/.exec(renderToStaticMarkup(element))![1];
    const color = (name: ColorIconName) => shapes(createElement(ColorIcon, { name, size: 14 }));
    expect(icon({ kind: "node", id: "brief", label: "brief.md" })).toBe(color("doc"));
    expect(icon({ kind: "node", id: "poster", label: "Poster" })).toBe(color("designs"));
    expect(icon({ kind: "node", id: "m", label: "Marketing" })).toBe(shapes(createElement(TeamFolderSquare, { team: { name: "Marketing", isGeneral: false } as never, size: 14 })));
    expect(icon({ kind: "task", id: "MKT-12", label: "Spring sale" })).toBe(color("tasks"));
    expect(icon({ kind: "routine", id: "r1", label: "Weekly digest" })).toBe(color("routines"));
    // A line that was pointed at is its own words; a layer is a part of a picture.
    expect(icon({ kind: "node", id: "brief", label: "The last line", parts: [{ kind: "line", label: "The last line" }] })).toBeNull();
    expect(icon({ kind: "node", id: "poster", label: "Title in Poster", parts: [{ kind: "layer", label: "Title" }] })).toBe(color("designs"));
    // The page's own word on it wins.
    expect(icon({ kind: "task", id: "MKT-12", label: "Spring sale", icon: null })).toBeNull();
    expect(icon({ kind: "task", id: "MKT-12", label: "Spring sale", icon: createElement(ColorIcon, { name: "flag", size: 14 }) })).toBe(color("flag"));
  });

  it("says that others won't see what the agent finds in the person's own files", () => {
    const at = workspace();
    loaded(at, chat(at, { memberCount: 1 }), []);
    at.client.setQueryData(["chats", "chat-1", "members"], people(SAM));
    expect(says(drawn(at, "chat-1"))).toEqual([]);
    const note = "Others in this chat won't see what the agent finds in your files.";
    boxIn(at, "chat-1").box.composer.myFiles!.onChange(true);
    expect(says(drawn(at, "chat-1"))).toEqual([note]);
    boxIn(at, "chat-1").box.composer.myFiles!.onChange(false);
    // One of them on the message, or as what it is about, is the same.
    draftsOf(at.workspaceId).addFiles("chat-1", [{ id: "salary" }]);
    expect(says(drawn(at, "chat-1"))).toEqual([note]);
    draftsOf(at.workspaceId).removeFile("chat-1", "salary");
    expect(says(drawn(at, "chat-1", { about: { about: { kind: "node", id: "salary", label: "salary.csv" }, clear: () => undefined } }))).toEqual([note]);
  });

  it("shows a folder only its chat's creator changes as off", () => {
    const at = workspace();
    loaded(at, { ...chat(at, { createdBy: SAM.userId, access: "reply", memberCount: 1 }), focus: MARKETING } as never, []);
    expect(button(drawn(at, "chat-1"), "Works in Marketing. Only the person who started the chat changes it")).toContain('aria-disabled="true"');
  });
});

type Props = Record<string, any>;
/** The parts of the box as it drew them, with what each was given: what a browser would call is called here. */
const partsOf = (drawing: unknown): Array<ReactElement<Props>> =>
  Array.isArray(drawing) ? drawing.flatMap(partsOf) : isValidElement<Props>(drawing) ? [drawing, ...partsOf(drawing.props.children)] : [];
const theMic = (props: Props) => "onStateChange" in props;
const theText = (props: Props) => "data-message-box" in props;
const theSend = (props: Props) => "canSend" in props;
const theQueue = (props: Props) => "onQueue" in props;
const theStop = (props: Props) => "stopping" in props;

/**
 * The box in someone's hands: what it sent is listed (and that it stopped the agent), with how often
 * its text took the keyboard, a key can be pressed in it, and its caret stands at `caret`. `first`:
 * what happened in it before, such as the microphone being turned on.
 */
function inHand(
  at: Scene,
  chatId: string | null,
  { caret = 0, first, ...options }: Partial<ChatComposerOptions> & { caret?: number; first?: (part: (is: (props: Props) => boolean) => Props) => void } = {},
) {
  const { composer } = boxIn(at, chatId, options).box;
  const sent: Array<DeliveryMode | "now" | "stop"> = [];
  const partIn = (drawing: unknown) => (is: (props: Props) => boolean) => partsOf(drawing).find(({ props }) => is(props))?.props as Props;
  let before = false;
  const part = partIn(
    hookValue(at, () => {
      const drawing = Composer({ ...composer, onSend: (delivery) => void sent.push(delivery ?? "now"), onStop: () => void sent.push("stop") });
      // Changing its state while it is drawn draws it again.
      if (!before) {
        before = true;
        partIn(drawing)(theText).onSelect({ currentTarget: { selectionStart: caret } });
        first?.(partIn(drawing));
      }
      return drawing;
    }),
  );
  let focused = 0;
  const field = { selectionStart: caret, selectionEnd: caret, focus: () => void focused++ };
  part(theText).ref.current = field;
  /** Presses a key in the text, on a button of the box, or in one of its menus; answers whether the box took it. */
  const press = (key: Partial<KeyboardEvent> & { key: string }, where: "text" | "button" | "menu" = "text") => {
    const pressed = { code: key.key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...key };
    let taken = false;
    part((props) => props["data-slot"] === "message-box").onKeyDownCapture({
      ...pressed,
      nativeEvent: pressed,
      target: where === "text" ? field : {},
      currentTarget: { contains: () => where !== "menu" },
      preventDefault: () => (taken = true),
      stopPropagation: () => undefined,
    });
    return taken;
  };
  return { part, press, sent, focused: () => focused };
}

describe("the round button", () => {
  const atWork = () => {
    const at = workspace();
    loaded(at, chat(at), [message({ id: "m1", runId: "run-1" })]);
    working(at, "run-1");
    return at;
  };

  it("is Stop while an agent works and nothing is written, and Send again with words, with Queue beside it", () => {
    const at = atWork();
    expect(buttons(drawn(at, "chat-1")).at(-1)).toBe("Stop the agent");
    draftsOf(at.workspaceId).write("chat-1", "Use the Q4 numbers");
    expect(buttons(drawn(at, "chat-1")).slice(-2)).toEqual(["Queue for after this work", "Send now"]);
    // Sent, and waiting for its file: neither sends it again.
    draftsOf(at.workspaceId).addUploads("chat-1", [upload()]);
    draftsOf(at.workspaceId).ask("chat-1");
    const waits = drawn(at, "chat-1");
    expect([isOff(waits, "Queue for after this work"), isOff(waits, "Sending")]).toEqual([true, true]);
  });

  it("gives the keyboard back to the text when it is pressed, and Queue too: it goes off, or gives way to another", () => {
    const at = atWork();
    const empty = inHand(at, "chat-1");
    // Pressed with a key, which is no click.
    empty.part(theStop).onStop({ detail: 0 });
    expect([empty.sent, empty.focused()]).toEqual([["stop"], 1]);
    draftsOf(at.workspaceId).write("chat-1", "Use the Q4 numbers");
    const written = inHand(at, "chat-1");
    written.part(theSend).onSend();
    expect([written.sent, written.focused()]).toEqual([["now"], 1]);
    written.part(theQueue).onQueue();
    expect([written.sent, written.focused()]).toEqual([["now", "follow_up"], 2]);
    // Not on a touch screen, where the keyboard would come up over the chat.
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(pointer: coarse)" }));
    written.part(theSend).onSend();
    expect([written.sent.length, written.focused()]).toEqual([3, 2]);
  });

  it("hands its text to the microphone, whose note goes with the button that puts it away", () => {
    const at = workspace();
    loaded(at, chat(at), []);
    const box = inHand(at, "chat-1");
    box.part(theMic).returnFocus.current.focus();
    expect(box.focused()).toBe(1);
  });

  it("isn't Stop for the second half of a double click on Send, which stood there until its first half", () => {
    const box = inHand(atWork(), "chat-1");
    box.part(theStop).onStop({ detail: 2 });
    expect([box.sent, box.focused()]).toEqual([[], 1]);
    // Whoever goes on clicking means it.
    box.part(theStop).onStop({ detail: 3 });
    box.part(theStop).onStop({ detail: 1 });
    expect(box.sent).toEqual(["stop", "stop"]);
  });

  it("is a plain Send where the message can't go into the run at work: someone else's", () => {
    const at = workspace();
    loaded(at, chat(at, { access: "reply", createdBy: SAM.userId, memberCount: 1 }), [message({ id: "m1", runId: "run-1" })]);
    working(at, "run-1", SAM);
    expect(button(drawn(at, "chat-1"), "Stop the agent")).toContain('aria-disabled="true"');
    draftsOf(at.workspaceId).write("chat-1", "Use the Q4 numbers");
    const names = buttons(drawn(at, "chat-1"));
    expect(names.at(-1)).toBe("Send");
    expect(names).not.toContain("Queue for after this work");
  });

  it("turns, and takes no second press, while a new chat's first message is on its way; its words stay as they went", () => {
    const at = workspace();
    const drafts = draftsOf(at.workspaceId);
    drafts.write("home", "Plan the spring sale");
    drafts.take("home", { held: true });
    const html = drawn(at, null, HOME);
    expect(button(html, "Sending")).toContain('aria-busy="true"');
    expect(isOff(html, "Sending")).toBe(true);
    expect(field(html)[0]).toContain("readOnly");
    expect(field(html)[1]).toBe("Plan the spring sale");
    // Nor does the @ list open over them.
    drafts.giveBack("home");
    drafts.write("home", "Check @salary");
    drafts.take("home", { held: true });
    inHand(at, null, { ...HOME, caret: 13 }).press({ key: "Enter" });
    expect([drafts.get("home").text, drafts.get("home").files]).toEqual(["Check @salary", []]);
  });
});

describe("the box in someone's hands", () => {
  const SEND = { key: "Enter", metaKey: true };

  it("sends on ↵ and ⌘↵ from its text, on ⌘↵ alone from its buttons, and leaves its menus their keys", () => {
    const at = workspace();
    loaded(at, chat(at), []);
    draftsOf(at.workspaceId).write("chat-1", "Use the Q4 numbers");
    const box = inHand(at, "chat-1");
    expect([box.press({ key: "Enter" }), box.press(SEND), box.press(SEND, "button")]).toEqual([true, true, true]);
    expect(box.sent).toEqual(["now", "now", "now"]);
    expect([box.press({ key: "Enter" }, "button"), box.press({ key: "Enter" }, "menu"), box.press(SEND, "menu")]).toEqual([false, false, false]);
    expect(box.sent).toHaveLength(3);
  });

  it("lets ⌘↵ by while nothing is written: it is the waiting card's then", () => {
    const at = workspace();
    loaded(at, chat(at), []);
    const box = inHand(at, "chat-1");
    expect([box.press(SEND), box.press(SEND, "button")]).toEqual([false, false]);
    expect(box.sent).toEqual([]);
  });

  it("sends nothing while the microphone listens or its words are on their way: the message isn't whole yet", () => {
    const at = workspace();
    loaded(at, chat(at), []);
    draftsOf(at.workspaceId).write("chat-1", "Use the Q4 numbers");
    const listens = (state: "recording" | "transcribing", draftKey: string, options: Partial<ChatComposerOptions> = {}) =>
      inHand(at, "chat-1", { ...options, first: (part) => part(theMic).onStateChange(state, { workspaceId: at.workspaceId, draftKey }) });
    for (const state of ["recording", "transcribing"] as const) {
      const box = listens(state, "chat-1");
      expect([box.press({ key: "Enter" }), box.press(SEND), box.sent.length]).toEqual([true, true, 0]);
      expect(box.part(theSend).canSend).toBe(false);
      // What is said for another chat holds up nothing here.
      const other = listens(state, "chat-2");
      expect([other.press({ key: "Enter" }), other.sent.length, other.part(theSend).canSend]).toEqual([true, 1, true]);
    }
    // Nor does Esc, which cancels what is being said, take away what the message is about.
    draftsOf(at.workspaceId).write("chat-1", "");
    const about = { about: { kind: "node" as const, id: "brief", label: "brief.md" }, clear: () => undefined };
    expect(listens("recording", "chat-1", { about }).press({ key: "Escape" })).toBe(false);
    expect(listens("recording", "chat-2", { about }).press({ key: "Escape" })).toBe(true);
  });

  it("adds what ↵ picks in the @ list while there is room, and sends where nothing is called that", () => {
    const at = workspace();
    loaded(at, chat(at), []);
    const drafts = draftsOf(at.workspaceId);
    drafts.write("chat-1", "Check @salary");
    const box = inHand(at, "chat-1", { caret: 13 });
    expect([box.press({ key: "Enter" }), box.sent.length]).toEqual([true, 0]);
    expect([drafts.get("chat-1").text.trim(), drafts.get("chat-1").files.map(({ id }) => id)]).toEqual(["Check", ["salary"]]);

    drafts.removeFile("chat-1", "salary");
    drafts.addFiles("chat-1", Array.from({ length: MAX_ATTACHMENTS }, (_, n) => ({ id: `file-${n}`, name: `File ${n}` })));
    drafts.write("chat-1", "Check @salary");
    inHand(at, "chat-1", { caret: 13 }).press({ key: "Enter" });
    expect(drafts.get("chat-1").files).toHaveLength(MAX_ATTACHMENTS);
    // The thing the message is about is one of them.
    drafts.removeFile("chat-1", "file-0");
    drafts.write("chat-1", "Check @salary");
    inHand(at, "chat-1", { caret: 13, about: { about: { kind: "node", id: "poster", label: "Poster" }, clear: () => undefined } }).press({ key: "Enter" });
    expect(drafts.get("chat-1").files).toHaveLength(MAX_ATTACHMENTS - 1);

    drafts.write("chat-1", "Write to @nobodycalledthat");
    const plain = inHand(at, "chat-1", { caret: 26 });
    expect([plain.press({ key: "Enter" }), plain.sent]).toEqual([true, ["now"]]);
  });

  it("puts the keyboard in its text on a press on an empty part of it, and leaves the rest alone", () => {
    const box = inHand(workspace(), null, HOME);
    /** Presses the mouse on a part of the box; answers whether the box took it. `on`: what is there, `inside` the box or a menu of it. */
    const press = (on: string | null, { inside = true, ...change }: { inside?: boolean; button?: number; defaultPrevented?: boolean } = {}) => {
      let taken = false;
      box.part((props) => props["data-slot"] === "message-box").onMouseDown({
        button: 0,
        defaultPrevented: false,
        target: { closest: (tags: string) => (on && tags.split(", ").includes(on) ? {} : null) },
        currentTarget: { contains: () => inside },
        preventDefault: () => (taken = true),
        ...change,
      });
      return taken;
    };
    expect([press(null), box.focused()]).toEqual([true, 1]);
    expect([press("button"), press("textarea"), press("p"), press(null, { inside: false }), press(null, { button: 2 }), press(null, { defaultPrevented: true })]).not.toContain(true);
    expect(box.focused()).toBe(1);
  });

  it("takes away with × what is pointed at in a file, and only then the file, added to the message or not", () => {
    const at = workspace();
    const drafts = draftsOf(at.workspaceId);
    drafts.addFiles("home", [{ id: "brief", name: "brief.md" }]);
    const file: BoxAbout = { kind: "node", id: "brief", label: "brief.md" };
    let cleared = 0;
    const takeAway = (about: BoxAbout) => inHand(at, null, { ...HOME, about: { about, clear: () => cleared++ } }).part((props) => "onClear" in props).onClear();
    takeAway({ ...file, label: "The last line", parts: [{ kind: "line", label: "The last line" }] });
    expect([cleared, drafts.get("home").files.length]).toEqual([1, 1]);
    takeAway(file);
    expect([cleared, drafts.get("home").files.length]).toEqual([2, 0]);
  });

  it("takes a copied picture and leaves the text that came with it to the field, but adds nothing to a message on its way", () => {
    const at = workspace();
    const drafts = draftsOf(at.workspaceId);
    // The chat their files go into is never made here, so nothing is uploaded.
    server(at, { "POST /v1/workspaces/:id/chats": later().answer });
    /** Pastes a picture; answers whether the field was kept from pasting what else was copied. */
    const paste = (types: string[]) => {
      let kept = false;
      const picture = new File([new Uint8Array(3)], "image.png", { type: "image/png" });
      inHand(at, null, HOME).part(theText).onPaste({
        clipboardData: { types, items: [{ kind: "file", type: "image/png", getAsFile: () => picture, webkitGetAsEntry: () => null }] },
        preventDefault: () => (kept = true),
      });
      return kept;
    };
    expect([paste(["Files"]), paste(["text/plain", "Files"])]).toEqual([true, false]);
    expect(drafts.get("home").uploads).toHaveLength(2);
    drafts.write("home", "What is wrong here?");
    for (const { key } of drafts.get("home").uploads) drafts.uploadChanged({ type: "remove", key });
    drafts.take("home", { held: true });
    paste(["Files"]);
    expect(drafts.get("home").uploads).toEqual([]);
  });
});

describe("what the microphone took down", () => {
  it("goes in at the caret, or at the end of the chat it was said for when that isn't on screen any more", () => {
    const at = workspace();
    const drafts = draftsOf(at.workspaceId);
    loaded(at, chat(at), []);
    drafts.write("chat-1", "Ask Sam pricing");
    drafts.write("chat-2", "Thanks for the numbers.");
    const { onText } = inHand(at, "chat-1", { caret: 8 }).part(theMic);
    onText("They look right.", { workspaceId: at.workspaceId, draftKey: "chat-2" });
    expect([drafts.get("chat-1").text, drafts.get("chat-2").text]).toEqual(["Ask Sam pricing", "Thanks for the numbers. They look right."]);
    onText("about", { workspaceId: at.workspaceId, draftKey: "chat-1" });
    expect([drafts.get("chat-1").text, drafts.get("chat-2").text]).toEqual(["Ask Sam about pricing", "Thanks for the numbers. They look right."]);
  });

  it("goes to the box it was said for, also when another workspace's Home is on screen by then", () => {
    const [acme, labs] = [workspace(), workspace()];
    const written = (at: Scene) => draftsOf(at.workspaceId).get("home").text;
    draftsOf(labs.workspaceId).write("home", "For the lab:");
    drawn(labs, null, HOME);
    mic.props!.onText("plan the spring sale", { workspaceId: acme.workspaceId, draftKey: "home" });
    expect([written(acme), written(labs)]).toEqual(["plan the spring sale", "For the lab:"]);
    mic.props!.onText("new shelves", { workspaceId: labs.workspaceId, draftKey: "home" });
    expect([written(acme), written(labs)]).toEqual(["plan the spring sale", "For the lab: new shelves"]);
  });
});

describe("the line under the words", () => {
  it("says what a message waits for", () => {
    const at = workspace();
    const drafts = draftsOf(at.workspaceId);
    loaded(at, chat(at), []);
    drafts.write("chat-1", "What is wrong here?");
    drafts.addUploads("chat-1", [upload()]);
    drafts.ask("chat-1");
    expect(says(drawn(at, "chat-1"))).toEqual(["Sends once the files are uploaded"]);
    drafts.ask("chat-1", "follow_up");
    expect(says(drawn(at, "chat-1"))).toEqual(["Queues once the files are uploaded"]);
    drafts.uploadChanged({ type: "remove", key: "up-1" });
    drafts.take("chat-1", { held: false });
    drafts.write("chat-1", "And here?");
    drafts.ask("chat-1");
    expect(says(drawn(at, "chat-1"))).toEqual(["Sends after the one before it"]);
  });

  it("says that there is no connection, and that the message goes when it is back", () => {
    const at = workspace();
    network.online = false;
    expect(says(drawn(at, null, HOME))).toEqual(["No connection. Messages wait here."]);
    const drafts = draftsOf(at.workspaceId);
    drafts.write("home", "Plan the spring sale");
    drafts.ask("home");
    expect(says(drawn(at, null, HOME))).toEqual(["No connection. Sends when it's back."]);
  });
});
