import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { designExtensions, type DesignApi } from "../extensions";
import { useDocumentStyle, useKitCss, useKitFolder } from "../brand-kit/kit-data";
import { ArtboardFrame } from "./artboard-frame";
import { artboardSize, withAssetUrls } from "./artboard-html";
import { fitScale, presentKey, startIndex, stepIndex } from "./navigation";
import { PRESENT_SHORTCUT, startPresenting, stopPresenting, usePresenting } from "./store";

/*
 * Present (⌥P, W110): the design's artboards one at a time, full screen, in the Artboards
 * panel's order. Arrows, Space and the page keys step; a click on the right half goes on, on the
 * left half goes back; Esc leaves. What shows is what the canvas shows the person, live values
 * included (the canvas's render transforms run here too). Nothing leaves the browser.
 */

/**
 * Present on the page of an open design: its key, and the full screen while it is on. It always stays
 * there, whatever the page shows, because the menu and Share only start it.
 */
export function PresentHost({ api }: { api: DesignApi }) {
  const presenting = usePresenting();
  const { nodeId, artboards } = api.design;
  const isEmpty = artboards.length === 0;
  const picked = api.selection.artboard;
  useEffect(() => {
    if (isEmpty) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!asksToPresent(event)) return;
      event.preventDefault();
      startPresenting(nodeId, picked);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [nodeId, picked, isEmpty]);
  return presenting.designNodeId === nodeId ? createPortal(<Presenter api={api} from={presenting.from} />, document.body) : null;
}

/** ⌥P, wherever the page has the keyboard. In a field it types what it types there (π on a Mac). */
export function asksToPresent(event: KeyboardEvent): boolean {
  return !event.defaultPrevented && matchesShortcut(event, PRESENT_SHORTCUT) && !(event.target as Element | null)?.closest?.("input, textarea, [contenteditable='true']");
}

function Presenter({ api, from }: { api: DesignApi; from: string | null }) {
  const { design } = api;
  const order = design.artboards.map((artboard) => artboard.id);
  const [index, setIndex] = useState(() => startIndex(order, from ?? api.selection.artboard));
  const [screen, setScreen] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const root = useRef<HTMLDivElement>(null);
  const [hint, setHint] = useState(true);

  // The canvas's render transforms (live values), called in the same order every render.
  const transforms = designExtensions().renderTransforms.map((transform) => transform.useTransform(api));
  const kitFolder = useKitFolder(design.kitPath);
  const kitCss = useKitCss(kitFolder, design.kit);
  useDocumentStyle(kitCss.fontFaces);

  const count = design.artboards.length;
  const current = design.artboards[Math.min(index, count - 1)];

  // Full screen while presenting; leaving full screen (Esc) ends it.
  useEffect(() => {
    const element = root.current;
    let entered = false;
    element
      ?.requestFullscreen?.()
      .then(() => {
        entered = true;
      })
      .catch(() => {
        // Not allowed here (an embedded frame, a headless browser): the overlay fills the window.
      });
    const onChange = () => {
      if (entered && !document.fullscreenElement) stopPresenting();
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, []);

  useEffect(() => {
    const onResize = () => setScreen({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = presentKey(event.key, event.shiftKey);
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      if (action === "close") stopPresenting();
      else setIndex((at) => stepIndex(at, count, action));
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [count]);

  useEffect(() => {
    const timer = setTimeout(() => setHint(false), 2500);
    return () => clearTimeout(timer);
  }, [index]);

  const html = useMemo(() => {
    if (!current) return "";
    let out = current.html;
    for (const transform of transforms) if (transform) out = transform(current.id, out);
    return withAssetUrls(out, design.assetUrl);
    // Transforms are new functions each render; the artboard and its values decide.
  }, [current, ...transforms, design.assetUrl]);

  // The design lost its artboards while presenting: there is nothing to show.
  useEffect(() => {
    if (!current) stopPresenting();
  }, [current]);
  if (!current) return null;
  const size = artboardSize(current.tree, api.measure(current.id, current.tree.root.oid));
  const scale = fitScale(size, screen, 0);
  const name = current.tree.name ?? `Artboard ${index + 1}`;

  return (
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={`Presenting ${design.name}`}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black select-none"
      onClick={(event) => setIndex((at) => stepIndex(at, count, event.clientX < window.innerWidth / 2 ? "previous" : "next"))}
      onMouseMove={() => setHint(true)}
    >
      <ArtboardFrame html={html} css={kitCss.variables} width={size.width} height={size.height} scale={scale} label={name} />
      <div
        className="pointer-events-none fixed bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-white/12 px-3 py-1.5 text-xs text-white/85 backdrop-blur transition-opacity duration-300"
        style={{ opacity: hint ? 1 : 0 }}
      >
        <span className="font-medium text-white">
          {index + 1} / {count}
        </span>
        <span className="max-w-64 truncate">{name}</span>
        <span className="text-white/50">← → to step · Esc to leave</span>
      </div>
    </div>
  );
}
