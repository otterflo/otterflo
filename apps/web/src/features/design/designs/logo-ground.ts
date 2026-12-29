import { luminance, luminanceOf } from "../brand-kit/labels";

/*
 * What a logo stands on in its kit's picture: the kit's dark color or white, whichever hides less of it.
 * A file's name doesn't say it: "mark.svg" can be dark letters, and a white one is only made for the dark.
 */

export type LogoGround = "ink" | "white";

/** Two colors closer than this can't be told apart in a small picture. */
const SEEN = 1.5;

const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** By the logo's pixels (red, green, blue, opacity, each 0 to 255). Both do for a logo with a ground of its own: then the dark one. */
export function logoGround(pixels: ArrayLike<number>, ink: string): LogoGround {
  const dark = luminanceOf(ink) ?? 0;
  let lostOnInk = 0;
  let lostOnWhite = 0;
  for (let at = 0; at < pixels.length; at += 4) {
    if (pixels[at + 3]! < 128) continue;
    const own = luminance(pixels[at]!, pixels[at + 1]!, pixels[at + 2]!);
    if (contrast(own, dark) < SEEN) lostOnInk += 1;
    if (contrast(own, 1) < SEEN) lostOnWhite += 1;
  }
  return lostOnInk <= lostOnWhite ? "ink" : "white";
}

/** The side of the small picture its pixels are read from. */
const SIDE = 48;

/** The same for a picture that has loaded. White when its pixels can't be read: most logos are made for it. */
export function logoGroundOf(image: HTMLImageElement, ink: string): LogoGround {
  try {
    const { naturalWidth, naturalHeight } = image;
    const scale = SIDE / Math.max(naturalWidth, naturalHeight, 1);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(naturalHeight * scale));
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return logoGround(context.getImageData(0, 0, canvas.width, canvas.height).data, ink);
  } catch {
    return "white";
  }
}
