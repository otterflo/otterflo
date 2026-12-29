import { useLayoutEffect, useRef } from "react";
import { keepOutOfTabs, RESET_CSS } from "../canvas/artboard-html";

/*
 * One artboard drawn outside the canvas, in a shadow root of its own (contracts/design.md,
 * "Showing a design"): its sanitized HTML, the canvas's own reset and the kit's variables, scaled as
 * asked, so it is the same picture as on the canvas and in an export. The HTML comes from the design
 * view, already sanitized; nothing here runs script.
 */

const BOARD_CSS = `
.board { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
`;

export function ArtboardFrame({
  html,
  css,
  width,
  height,
  scale,
  label,
  onHeight,
}: {
  html: string;
  /** The kit's variables. */
  css: string;
  width: number;
  height: number;
  scale: number;
  label: string;
  /** Told how high the artboard came out, and again when that changes: for one that is as high as what is in it. */
  onHeight?: (height: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const root = element.shadowRoot ?? element.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${RESET_CSS}${BOARD_CSS}${css}</style><div class="board">${html}</div>`;
    keepOutOfTabs(root);
  }, [html, css]);
  // Apart from the drawing: a page that changes its width draws nothing again.
  useLayoutEffect(() => {
    const board = host.current?.shadowRoot?.querySelector<HTMLElement>(".board");
    board?.setAttribute("style", `transform: scale(${scale}); width: ${width}px; height: ${height}px;`);
  }, [html, css, width, height, scale]);
  useLayoutEffect(() => {
    const artboard = host.current?.shadowRoot?.querySelector<HTMLElement>(".board > *");
    if (!artboard || !onHeight) return;
    const tell = () => onHeight(Math.max(1, artboard.offsetHeight));
    tell();
    // Images and fonts that come later move what is under them.
    const observer = new ResizeObserver(tell);
    observer.observe(artboard);
    return () => observer.disconnect();
  }, [html, css, width, onHeight]);
  return (
    <div
      ref={host}
      role="img"
      aria-label={label}
      className="relative overflow-hidden forced-color-adjust-none"
      style={{ width: Math.round(width * scale), height: Math.round(height * scale) }}
    />
  );
}
