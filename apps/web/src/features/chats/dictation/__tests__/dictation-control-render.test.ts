import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Me } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { dictationQuery, type DictationInfo } from "../api";
import { DictationControl, type DictationControlProps } from "../dictation-control";

/* The mic in the composer: shown with a server engine, hidden with none (no speech recognition here, in Node). */

const workspace = { id: "ws-1", name: "Acme", slug: "acme", logo: null, color: null, role: "member" as const };
const me = { user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example" }, workspaces: [], activeWorkspaceId: "ws-1" } as unknown as Me;

function render(info: DictationInfo | null, props: Partial<DictationControlProps> = {}, Control: (props: DictationControlProps) => ReactNode = DictationControl): string {
  const client = new QueryClient();
  if (info) client.setQueryData(dictationQuery("ws-1").queryKey, info);
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(ActiveWorkspaceContext, { value: { me, workspace } }, createElement(Control, { draftKey: "chat-1", onText: () => undefined, ...props })),
    ),
  );
}

type Click = (event: { detail: number }) => void;
type OpenChange = (open: boolean, details: { reason: string }) => void;
interface Handlers {
  onClick: Click;
  onOpenChange: OpenChange;
  /** What its popover stands beside. */
  anchor: () => unknown;
}
/** What the control drew does with `what`: the mic's button is inside its popover's and its tooltip's. */
function handlerIn<What extends keyof Handlers>(drawing: ReactNode, what: What): Handlers[What] | null {
  if (Array.isArray(drawing)) return drawing.reduce<Handlers[What] | null>((found, each: ReactNode) => found ?? handlerIn(each, what), null);
  if (!isValidElement<Partial<Handlers> & { render?: ReactNode; children?: ReactNode }>(drawing)) return null;
  const { render: button, children } = drawing.props;
  return (drawing.props[what] as Handlers[What] | undefined) ?? handlerIn(button, what) ?? handlerIn(children, what);
}

/** The classes of the part that says `words`, wherever it stands in what the control drew: a tip isn't on the page until it opens. */
function classOf(words: string, drawing: ReactNode): string | null {
  if (Array.isArray(drawing)) return drawing.reduce<string | null>((found, each: ReactNode) => found ?? classOf(words, each), null);
  if (!isValidElement<{ className?: string; children?: ReactNode }>(drawing)) return null;
  const { className, children } = drawing.props;
  return children === words ? (className ?? "") : classOf(words, children);
}

/** The control, drawn once, with what the page does with it. */
function drawn(info: DictationInfo, props: Partial<DictationControlProps> = {}): Handlers & { drawing: ReactNode } {
  let drawing: ReactNode = null;
  render(info, props, (own) => (drawing = DictationControl(own)));
  return { drawing, onClick: handlerIn(drawing, "onClick")!, onOpenChange: handlerIn(drawing, "onOpenChange")!, anchor: handlerIn(drawing, "anchor")! };
}

/** A page that can record: a microphone API and a recorder (no speech recognition). */
const recordingPage = () => vi.stubGlobal("window", { navigator: { mediaDevices: { getUserMedia: () => undefined } }, MediaRecorder: class {} });

describe("DictationControl", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the mic and its menu when the workspace transcribes on the server", () => {
    recordingPage();
    const html = render({ engine: "server", maxSeconds: 600, maxBytes: 25_000_000 });
    expect(html).toContain('aria-label="Dictate"');
    expect(html).toMatch(/aria-keyshortcuts="Shift\+(Meta|Control)\+Period"|aria-keyshortcuts="Control\+Shift\+Period"/);
    expect(html).not.toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-label="Microphone and language"');
    expect(html).toContain('data-state="idle"');
  });

  it("isn't turned on by the second half of a double click on Queue, which stood there until its first half", () => {
    recordingPage();
    const getUserMedia = vi.fn(() => new Promise(() => undefined));
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
    const { onClick } = drawn({ engine: "server", maxSeconds: 600, maxBytes: 25_000_000 });
    onClick({ detail: 2 });
    expect(getUserMedia).not.toHaveBeenCalled();
    onClick({ detail: 1 });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it("stops listening at the first Esc, also while the words heard so far show over it", () => {
    const told: string[] = [];
    vi.stubGlobal("window", {
      webkitSpeechRecognition: class {
        start = () => told.push("start");
        stop = () => told.push("stop");
        abort = () => told.push("abort");
      },
    });
    const { onClick, onOpenChange } = drawn({ engine: null, maxSeconds: 600, maxBytes: 25_000_000 });
    onClick({ detail: 1 });
    // A click beside the words puts them away, and it goes on.
    onOpenChange(false, { reason: "outside-press" });
    expect(told).toEqual(["start"]);
    onOpenChange(false, { reason: "escape-key" });
    expect(told).toEqual(["start", "abort"]);
  });

  it("shows what it heard, and its notes, beside the whole message box: over the mic they'd lie on the words", () => {
    recordingPage();
    const { drawing, anchor } = drawn({ engine: "server", maxSeconds: 600, maxBytes: 25_000_000 });
    const box = {};
    const mic = { closest: (selector: string) => (selector === "[data-slot=message-box]" ? box : null) };
    (drawing as ReactElement<{ ref: { current: unknown } }>).props.ref.current = mic;
    expect(anchor()).toBe(box);
    // A mic somewhere else has only itself.
    mic.closest = () => null;
    expect(anchor()).toBe(mic);
  });

  it("says in its tip that the browser listens, in the tip's own color: the page's gray can't be read on it", () => {
    vi.stubGlobal("window", { webkitSpeechRecognition: class {} });
    const { drawing } = drawn({ engine: null, maxSeconds: 600, maxBytes: 25_000_000 });
    expect(classOf("Uses your browser's speech recognition", drawing)).toMatch(/\btext-background\b/);
    recordingPage();
    expect(classOf("Uses your browser's speech recognition", drawn({ engine: "server", maxSeconds: 600, maxBytes: 25_000_000 }).drawing)).toBeNull();
  });

  it("is off while sending is off", () => {
    recordingPage();
    const html = render({ engine: "server", maxSeconds: 600, maxBytes: 25_000_000 }, { disabled: true });
    expect(html).toMatch(/aria-label="Dictate"[^>]*disabled|disabled[^>]*aria-label="Dictate"/);
  });

  it("is hidden with no engine: no server dictation and no speech recognition in this browser", () => {
    expect(render({ engine: null, maxSeconds: 600, maxBytes: 25_000_000 })).toBe("");
    // Still asking the server, with nothing to fall back to: nothing yet.
    expect(render(null)).toBe("");
  });

  it("is hidden where the page can't record and has no speech recognition, whatever the server says", () => {
    expect(render({ engine: "server", maxSeconds: 600, maxBytes: 25_000_000 })).toBe("");
  });
});
