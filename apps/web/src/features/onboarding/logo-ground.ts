/**
 * What a company's logo stands on in its square. A logo with a ground of its own brings it along.
 * One that is cut out stands on white, unless it is made of light colors only: then white would hide
 * it, and it stands on the company's main color, or on ink when that is light too.
 */
import { useEffect, useState } from "react";
import { textOn } from "./brand";

export interface LogoGround {
  color: string;
  /** The logo reaches the square's edges: its own ground goes on there. */
  full: boolean;
}

export const ON_WHITE: LogoGround = { color: "#FFFFFF", full: false };
const INK = "#0E0F12";

/** From a small copy of the picture: red, green, blue and alpha of each pixel, row by row. */
export function logoGround(pixels: ArrayLike<number>, width: number, height: number, brand: string): LogoGround {
  const count = width * height;
  let seen = 0;
  let clear = 0;
  let plain = 0;
  for (let at = 0; at < count; at += 1) {
    const alpha = pixels[at * 4 + 3]!;
    if (alpha < 250) clear += 1;
    if (alpha < 128) continue;
    seen += 1;
    if (onWhite(pixels, at) >= 1.6) plain += 1;
  }
  if (seen === 0) return ON_WHITE;
  if (clear / count < 0.01) return { color: cornerColor(pixels, width, height) ?? "#FFFFFF", full: true };
  if (plain / seen >= 0.1) return ON_WHITE;
  return { color: textOn(brand) === "#FFFFFF" ? brand : INK, full: false };
}

/** How well a pixel shows on white: 1 not at all, 21 like black. */
function onWhite(pixels: ArrayLike<number>, at: number): number {
  const channel = (offset: number) => {
    const c = pixels[at * 4 + offset]! / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 1.05 / (0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2) + 0.05);
}

/** The color all four corners share, or null for a photograph. */
function cornerColor(pixels: ArrayLike<number>, width: number, height: number): string | null {
  const corners = [0, width - 1, (height - 1) * width, height * width - 1].map((at) => [0, 1, 2].map((offset) => pixels[at * 4 + offset]!));
  const first = corners[0]!;
  if (corners.some((corner) => corner.some((value, index) => Math.abs(value - first[index]!) > 12))) return null;
  return `#${first.map((value) => value.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

/** Large enough to tell a thin letter, small enough to read at once. */
const SIDE = 64;

/** The ground for the picture at `src`, or null while it is being looked at. White when it can't be read. */
export function useLogoGround(src: string | null, brand: string): LogoGround | null {
  const [seen, setSeen] = useState<{ src: string; pixels: Uint8ClampedArray | null } | null>(null);
  useEffect(() => {
    if (!src) return;
    let live = true;
    const image = new Image();
    // The API's pictures go with the person's session, and may be read only when asked for this way.
    if (/^https?:/.test(src)) image.crossOrigin = "use-credentials";
    const done = (pixels: Uint8ClampedArray | null) => {
      if (live) setSeen({ src, pixels });
    };
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = SIDE;
        canvas.height = SIDE;
        const context = canvas.getContext("2d", { willReadFrequently: true })!;
        context.drawImage(image, 0, 0, SIDE, SIDE);
        done(context.getImageData(0, 0, SIDE, SIDE).data);
      } catch {
        done(null);
      }
    };
    image.onerror = () => done(null);
    image.src = src;
    return () => {
      live = false;
    };
  }, [src]);
  if (!src || seen?.src !== src) return null;
  return seen.pixels ? logoGround(seen.pixels, SIDE, SIDE, brand) : ON_WHITE;
}
