import { Extension, type AnyExtension, type Editor } from "@tiptap/core";
import { Collaboration, isChangeOrigin } from "@tiptap/extension-collaboration";
import { CollaborationCaret } from "@tiptap/extension-collaboration-caret";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { useEffect, useState, useSyncExternalStore, type RefObject } from "react";
import * as Y from "yjs";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { withAlpha } from "@/lib/live/colors";
import { pageInk } from "@/lib/page-ink";
import { useAgentActivity } from "@/shell/runtime/workspace-runtime";
import { useFollow, useNodePresence } from "./hooks";
import { PAGE_FIELD, type PageRoom, type RoomPerson } from "./page-room";

/*
 * A live page's editor parts (W143): the document bound to the room (Tiptap's collaboration
 * extension, its undo for your own changes only), people's carets with a name flag while they type
 * that folds to a cap after 3 s (hover shows the name), their selection at 20% of their color, a
 * 3px bar beside the block each person is in, the halftone sea in the corner of an agent's change
 * while it writes, and the viewport, for following.
 */

const TYPING_MS = 3_000;
const VIEWPORT_MS = 200;

/** The collaboration extensions for a page bound to a room. */
export function liveExtensions(room: PageRoom): AnyExtension[] {
  const local = room.awareness.getLocalState() as { user?: { userId: string; name: string; color: string } } | null;
  const user = local?.user ?? { userId: "", name: "", color: "#6B6B74" };
  return [
    Collaboration.configure({ document: room.doc, field: PAGE_FIELD }),
    CollaborationCaret.configure({
      provider: { awareness: room.awareness },
      user,
      render: (person) => caretElement(person as { name?: string; color?: string; userId?: string }),
      selectionRender: (person) => ({
        nodeName: "span",
        class: "live-selection",
        style: `background-color: ${withAlpha(pageInk(String(person.color ?? "#6B6B74")), 0.2)}`,
      }),
    }),
    liveTyping(room),
  ];
}

/** A caret: 2px in the person's color, with their name on a flag. */
function caretElement(person: { name?: string; color?: string; userId?: string }): HTMLElement {
  const caret = document.createElement("span");
  caret.className = "live-caret";
  caret.style.setProperty("--live-color", person.color ?? "#6B6B74");
  if (person.userId) caret.dataset.liveUser = person.userId;
  const flag = document.createElement("span");
  flag.className = "live-caret-flag";
  flag.textContent = person.name ?? "";
  caret.append(flag);
  // Folded to a cap until the awareness says they type.
  caret.dataset.typing = "false";
  return caret;
}

/**
 * The DOM node of the top-level block at `offset`, or null while the editor isn't mounted (or is
 * gone). Tiptap throws on `editor.view` before its view exists, which happens when a page opens
 * and the live layer measures in the same commit.
 */
function blockDom(editor: Editor, offset: number): Node | null {
  if (editor.isDestroyed) return null;
  try {
    return editor.view.nodeDOM(offset);
  } catch {
    return null;
  }
}

const typingKey = new PluginKey("liveTyping");

/** Says "typing" in awareness for 3 s after each of your edits, and shows who else is typing on their carets. */
function liveTyping(room: PageRoom): AnyExtension {
  return Extension.create({
    name: "liveTyping",
    addProseMirrorPlugins() {
      let timer: ReturnType<typeof setTimeout> | null = null;
      return [
        new Plugin({
          key: typingKey,
          view: (view) => {
            const mark = () => {
              const typing = new Map<string, boolean>();
              for (const [clientId, state] of room.awareness.getStates()) {
                if (clientId === room.awareness.clientID) continue;
                const userId = (state?.user as { userId?: string } | undefined)?.userId;
                if (userId) typing.set(userId, Boolean(typing.get(userId)) || state?.typing === true);
              }
              for (const caret of view.dom.querySelectorAll<HTMLElement>(".live-caret[data-live-user]")) {
                const next = typing.get(caret.dataset.liveUser ?? "") ? "true" : "false";
                if (caret.dataset.typing !== next) caret.dataset.typing = next;
              }
            };
            room.awareness.on("change", mark);
            return {
              update: mark,
              destroy: () => {
                room.awareness.off("change", mark);
                if (timer) clearTimeout(timer);
                room.awareness.setLocalStateField("typing", false);
              },
            };
          },
          appendTransaction: (transactions) => {
            if (!transactions.some((tr) => tr.docChanged && !isChangeOrigin(tr))) return null;
            if (room.awareness.getLocalState()?.typing !== true) room.awareness.setLocalStateField("typing", true);
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => room.awareness.setLocalStateField("typing", false), TYPING_MS);
            return null;
          },
        }),
      ];
    },
  });
}

interface Bar {
  key: string;
  top: number;
  height: number;
  colors: string[];
}

/**
 * Drawn over the page: people's gutter bars, the sea on an agent's change while it writes, and the
 * viewport (published as you scroll, followed when you follow someone in this page).
 */
export function LivePageLayer({
  editor,
  room,
  nodeId,
  scroller,
  surface,
}: {
  editor: Editor;
  room: PageRoom;
  nodeId: string;
  scroller: RefObject<HTMLDivElement | null>;
  surface: RefObject<HTMLDivElement | null>;
}) {
  const people = useSyncExternalStore(room.subscribePeople, room.getPeople);
  const [bars, setBars] = useState<Bar[]>([]);
  const [agentMark, setAgentMark] = useState<{ top: number; right: number } | null>(null);
  const { agents } = useNodePresence(nodeId);
  const activity = useAgentActivity();
  const writing = agents.length > 0 && activity.nodes.has(nodeId);
  const writer = agents[0] ?? null;
  const follow = useFollow();
  const followed = follow.status === "following" && follow.target.kind === "person" ? follow.target.userId : null;
  const [tick, setTick] = useState(0);

  // Re-measure after the editor changes and on resize.
  useEffect(() => {
    const bump = () => setTick((count) => count + 1);
    editor.on("update", bump);
    editor.on("transaction", bump);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(bump) : null;
    if (surface.current) observer?.observe(surface.current);
    return () => {
      editor.off("update", bump);
      editor.off("transaction", bump);
      observer?.disconnect();
    };
  }, [editor, surface]);

  useEffect(() => {
    const host = surface.current;
    if (!host || editor.isDestroyed) return;
    setBars(measureBars(editor, room, people, host));
    if (writing) {
      const marks = host.querySelectorAll<HTMLElement>("[data-hunk-index]");
      const last = marks[marks.length - 1];
      if (last) {
        const box = last.getBoundingClientRect();
        const base = host.getBoundingClientRect();
        setAgentMark({ top: box.top - base.top + 6, right: base.right - box.right + 2 });
      } else setAgentMark(null);
    } else setAgentMark(null);
  }, [editor, room, people, surface, tick, writing]);

  useViewport(editor, room, scroller, followed);

  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-[2]">
      {bars.map((bar) => (
        <div key={bar.key} className="absolute flex gap-0.5" style={{ top: bar.top, height: bar.height, left: 72 - 18 - (bar.colors.length - 1) * 5 }}>
          {bar.colors.map((color, index) => (
            <span key={index} className="h-full w-[3px] rounded-[2px]" style={{ backgroundColor: pageInk(color) }} />
          ))}
        </div>
      ))}
      {agentMark && writer ? (
        <div className="absolute flex items-center gap-1.5" style={{ top: agentMark.top, right: agentMark.right }}>
          <span className="flex h-4 items-center rounded-[4px] bg-agent px-1.5 text-[11px] leading-[14px] font-medium text-primary-foreground">
            {writer.agent.name}
          </span>
          <span className="flex size-4 items-center justify-center rounded-[4px] bg-agent-tint">
            <HalftoneSea state="working" size="glyph" label={`${writer.agent.name} is writing`} />
          </span>
        </div>
      ) : null}
    </div>
  );
}

/** Each top-level block someone's caret is in, with their colors side by side. */
function measureBars(editor: Editor, room: PageRoom, people: readonly RoomPerson[], host: HTMLElement): Bar[] {
  if (people.length === 0) return [];
  const base = host.getBoundingClientRect();
  const byBlock = new Map<number, string[]>();
  for (const person of people) {
    const index = blockIndexOf(room, person.head);
    if (index === null) continue;
    const colors = byBlock.get(index) ?? [];
    if (!colors.includes(person.color)) colors.push(person.color);
    byBlock.set(index, colors);
  }
  const bars: Bar[] = [];
  editor.state.doc.forEach((_node, offset, index) => {
    const colors = byBlock.get(index);
    if (!colors) return;
    const dom = blockDom(editor, offset);
    if (!(dom instanceof HTMLElement)) return;
    const box = dom.getBoundingClientRect();
    bars.push({ key: `${index}`, top: box.top - base.top + 1, height: Math.max(18, box.height - 2), colors });
  });
  return bars;
}

/** The top-level block index of a caret's relative position. */
function blockIndexOf(room: PageRoom, head: unknown): number | null {
  if (!head || typeof head !== "object") return null;
  try {
    const position = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(head), room.doc);
    if (!position) return null;
    const fragment = room.doc.getXmlFragment(PAGE_FIELD);
    if (position.type === fragment) return position.index;
    let type: Y.AbstractType<unknown> | null = position.type;
    while (type && type.parent !== fragment) type = type.parent as Y.AbstractType<unknown> | null;
    if (!type) return null;
    const index = fragment.toArray().indexOf(type as Y.XmlElement);
    return index >= 0 ? index : null;
  } catch {
    return null;
  }
}

/**
 * Publishes the block at the top of the view and how far it's scrolled past (`viewport`), and,
 * while following someone in this page, scrolls with theirs.
 */
function useViewport(editor: Editor, room: PageRoom, scroller: RefObject<HTMLDivElement | null>, followed: string | null) {
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const publish = () => {
      timer = null;
      const top = element.getBoundingClientRect().top;
      const fragment = room.doc.getXmlFragment(PAGE_FIELD);
      let found: { index: number; offset: number } | null = null;
      editor.state.doc.forEach((_node, offset, index) => {
        if (found) return;
        const dom = blockDom(editor, offset);
        if (!(dom instanceof HTMLElement)) return;
        const box = dom.getBoundingClientRect();
        if (box.bottom > top) found = { index, offset: Math.round(top - box.top) };
      });
      if (!found) return;
      const { index, offset } = found;
      const anchor = Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(fragment, index));
      room.awareness.setLocalStateField("viewport", { anchor, offset });
    };
    const onScroll = () => {
      if (timer) return;
      timer = setTimeout(publish, VIEWPORT_MS);
    };
    element.addEventListener("scroll", onScroll, { passive: true });
    publish();
    return () => {
      element.removeEventListener("scroll", onScroll);
      if (timer) clearTimeout(timer);
    };
  }, [editor, room, scroller]);

  // Following someone here: their viewport moves ours.
  useEffect(() => {
    if (!followed) return;
    const apply = () => {
      const element = scroller.current;
      if (!element || editor.isDestroyed) return;
      for (const [clientId, state] of room.awareness.getStates()) {
        if (clientId === room.awareness.clientID) continue;
        if ((state?.user as { userId?: string } | undefined)?.userId !== followed) continue;
        const viewport = state?.viewport as { anchor?: unknown; offset?: unknown } | undefined;
        if (!viewport?.anchor || typeof viewport.offset !== "number") continue;
        const position = (() => {
          try {
            return Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(viewport.anchor), room.doc);
          } catch {
            return null;
          }
        })();
        if (!position) continue;
        let target: HTMLElement | null = null;
        editor.state.doc.forEach((_node, offset, index) => {
          if (index === position.index) target = blockDom(editor, offset) as HTMLElement | null;
        });
        if (!target) continue;
        const box = (target as HTMLElement).getBoundingClientRect();
        const top = element.getBoundingClientRect().top;
        element.scrollTop += box.top - top + viewport.offset;
        return;
      }
    };
    apply();
    room.awareness.on("change", apply);
    return () => {
      room.awareness.off("change", apply);
    };
  }, [followed, editor, room, scroller]);
}
