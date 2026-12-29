import { memo, useLayoutEffect, useRef, type CSSProperties } from "react";
import type { BuildPhase } from "../activity/build-state";
import type { CanvasController } from "./canvas-controller";
import { applyBuild, drawnOids, registerBuildProperty, shadowContent } from "./artboard-html";
import { textKey } from "./keys";

/** A text layer being edited in place: committing hands back its new text. */
export interface TextEditing {
  artboard: string;
  oid: string;
}

/**
 * One artboard, drawn into a shadow root of its own (contracts/design.md, "Showing a design"),
 * from HTML that was sanitized first. While one of its text layers is being edited the drawing
 * holds still, so the caret stays where it is. The layers an agent is writing carry their build
 * phase as an attribute on the drawn DOM only (activity/build-state.ts, the halftone build).
 */

const NOTHING: ReadonlyMap<string, BuildPhase> = new Map();
export const ArtboardHost = memo(function ArtboardHost({
  id,
  html,
  css,
  x,
  y,
  editing,
  controller,
  onCommitText,
  build = NOTHING,
  onDrawn,
}: {
  id: string;
  /** Sanitized, with assets as blob: URLs and plug-ins' transforms applied. */
  html: string;
  css: string;
  x: number;
  y: number;
  /** The oid of the text layer being edited here, or null. */
  editing: string | null;
  controller: CanvasController;
  onCommitText: (artboard: string, oid: string, text: string | null) => void;
  /** The layers being built and their phases (the halftone build), put on the drawn DOM. */
  build?: ReadonlyMap<string, BuildPhase>;
  /** Called after each drawing with the oids it holds: writing layers it carries settle. */
  onDrawn?: (artboard: string, has: (oid: string) => boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const latestBuild = useRef(build);
  latestBuild.current = build;

  useLayoutEffect(() => {
    const host = ref.current;
    if (!host) return;
    if (!host.shadowRoot) host.attachShadow({ mode: "open" });
    registerBuildProperty();
    controller.register(id, host);
    return () => controller.register(id, null);
  }, [controller, id]);

  // Draw, unless a text layer is being edited (its DOM is what the person is typing in). A layer
  // made a moment ago isn't drawn yet: draw first, then edit it.
  useLayoutEffect(() => {
    const shadow = ref.current?.shadowRoot;
    if (!shadow) return;
    if (editing && shadow.querySelector(`[data-oid="${CSS.escape(editing)}"]`)) return;
    shadow.innerHTML = shadowContent(html, css);
    applyBuild(shadow, latestBuild.current);
    controller.rendered();
    if (onDrawn) {
      const oids = drawnOids(shadow);
      onDrawn(id, (oid) => oids.has(oid));
    }
    // onDrawn is stable for the canvas's life.
  }, [html, css, editing, controller]);

  // The build's phases change without a new drawing: put them on the drawn layers.
  useLayoutEffect(() => {
    const shadow = ref.current?.shadowRoot;
    if (shadow) applyBuild(shadow, build);
  }, [build]);

  // The artboard's size can change without its HTML changing (fonts, images loading).
  useLayoutEffect(() => {
    const root = ref.current?.shadowRoot?.querySelector("[data-artboard]");
    if (!root || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => controller.rendered());
    observer.observe(root);
    const images = Array.from(ref.current?.shadowRoot?.querySelectorAll("img") ?? []);
    const onLoad = () => controller.rendered();
    for (const image of images) image.addEventListener("load", onLoad);
    return () => {
      observer.disconnect();
      for (const image of images) image.removeEventListener("load", onLoad);
    };
  }, [html, css, controller]);

  // Editing a text layer in place: the element becomes editable, with its text selected.
  useLayoutEffect(() => {
    if (!editing) return;
    const element = controller.element(id, editing) as HTMLElement | null;
    if (!element) {
      onCommitText(id, editing, null);
      return;
    }
    const before = element.innerText;
    try {
      element.contentEditable = "plaintext-only";
    } catch {
      element.contentEditable = "true";
    }
    // Safari takes the keyboard from a button with the first letter typed in it, unless it is marked as one to focus.
    element.tabIndex = -1;
    element.focus({ preventScroll: true });
    const selection = (ref.current?.shadowRoot as ShadowRoot & { getSelection?: () => Selection | null })?.getSelection?.() ?? document.getSelection();
    // Not as a range: Safari takes none in a shadow root, and without a selection nothing typed is written.
    selection?.selectAllChildren(element);

    let done = false;
    const finish = (keep: boolean) => {
      if (done) return;
      done = true;
      const text = element.innerText.replace(/\n$/, "");
      // A key ended the edit: the next one is the canvas's again. After a press the keyboard is with what was pressed.
      if (ref.current?.shadowRoot?.activeElement === element) ref.current.closest<HTMLElement>("[tabindex]")?.focus({ preventScroll: true });
      element.contentEditable = "false";
      onCommitText(id, editing, keep && text !== before ? text : null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      event.stopPropagation();
      // The key that ends or drops a word an input method is making is the method's own. Safari tells it by the key code only.
      if (event.isComposing || event.keyCode === 229) return;
      const action = textKey(event, element.closest("button") !== null);
      if (!action) return;
      event.preventDefault();
      if (action.type === "write") document.execCommand("insertText", false, action.text);
      else finish(true);
    };
    const onBlur = () => finish(true);
    element.addEventListener("keydown", onKeyDown);
    element.addEventListener("blur", onBlur);
    return () => {
      element.removeEventListener("keydown", onKeyDown);
      element.removeEventListener("blur", onBlur);
      finish(true);
    };
    // onCommitText is stable for the canvas's life.
  }, [editing, id, controller]);

  // The build's dots in the agent blue, the theme's primary (`--sea-build`): it
  // reads on a light artboard and a dark one alike. Custom properties reach into the shadow root.
  return <div ref={ref} data-artboard-host={id} style={{ left: x, top: y, "--otterflo-build-ink": "var(--sea-build)" } as CSSProperties} />;
});
