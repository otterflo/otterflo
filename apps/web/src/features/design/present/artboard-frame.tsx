import { useLayoutEffect, useRef } from "react";

/*
 * One artboard drawn outside the canvas, in a shadow root of its own (contracts/design.md,
 * "Showing a design"): its sanitized HTML, a reset and the kit's variables, scaled as asked.
 * The HTML comes from the design view, already sanitized; nothing here runs script.
 */

const RESET = `
:host { all: initial; display: block; }
*, *::before, *::after { box-sizing: border-box; }
h1, h2, h3, h4, h5, h6, p, ul, ol, figure, blockquote { margin: 0; }
img, svg { max-width: none; }
.board { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
`;

export function ArtboardFrame({
  html,
  css,
  width,
  height,
  scale,
  label,
}: {
  html: string;
  /** The kit's variables. */
  css: string;
  width: number;
  height: number;
  scale: number;
  label: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const root = element.shadowRoot ?? element.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${RESET}${css}</style><div class="board" style="transform: scale(${scale}); width: ${width}px; height: ${height}px;">${html}</div>`;
  }, [html, css, width, height, scale]);
  return (
    <div
      ref={host}
      role="img"
      aria-label={label}
      className="relative overflow-hidden"
      style={{ width: Math.round(width * scale), height: Math.round(height * scale) }}
    />
  );
}
