import { useEffect } from "react";
import { teamGradient } from "@otterflo/ui/lib/team-colors";

/*
 * The browser tab (W91a): "Fernway Software · Otterflo" with the workspace's square as its icon,
 * so tabs on different workspaces tell themselves apart. Pages outside a workspace put the app's
 * title and icon back.
 */

const APP_TITLE = "Otterflo";
const APP_ICON = "/favicon.svg";
const HEX = /^#[0-9a-f]{6}$/i;
const SIZE = 64;

/** "Fernway Software · Otterflo". */
export function tabTitle(name: string | null): string {
  return name ? `${name} · ${APP_TITLE}` : APP_TITLE;
}

/** White or ink on a colour, whichever reads better (as the workspace square picks). */
function letterColor(hex: string): string {
  const channel = (index: number) => {
    const c = parseInt(hex.slice(index, index + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return 1.05 / (luminance + 0.05) >= (luminance + 0.05) / 0.05 ? "#FFFFFF" : "#0E0F12";
}

const escapeXml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The workspace square without a logo, as an SVG data URL: its letter on its colour (or the indigo blend). */
export function letterIcon(name: string, color: string | null | undefined): string {
  const letter = escapeXml(name.trim().charAt(0).toUpperCase() || "?");
  const brand = color && HEX.test(color) ? color : null;
  const fill = brand ?? "url(#g)";
  const ink = brand ? letterColor(brand) : "#FFFFFF";
  // The indigo blend's two ends, from the team colours (packages/ui).
  const stops = brand ? "" : gradientStops();
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 64 64">` +
    (stops ? `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">${stops}</linearGradient></defs>` : "") +
    `<rect width="64" height="64" rx="14" fill="${fill}"/>` +
    `<text x="32" y="44" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="34" font-weight="700" fill="${ink}">${letter}</text>` +
    `</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function gradientStops(): string {
  const colors = teamGradient("indigo").gradient.match(/#[0-9a-f]{6}/gi) ?? ["#4A12E0", "#7C3AED"];
  return colors.map((color, index) => `<stop offset="${colors.length > 1 ? index / (colors.length - 1) : 0}" stop-color="${color}"/>`).join("");
}

/** A logo drawn into the square, as a PNG data URL; null when it can't be read (then the letter). */
async function logoIcon(logo: string): Promise<string | null> {
  try {
    const image = new Image();
    // The avatar route answers members with the session cookie; CORS lets the app read it back.
    image.crossOrigin = "use-credentials";
    image.decoding = "async";
    image.src = logo;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = SIZE;
    canvas.height = SIZE;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.beginPath();
    context.roundRect(0, 0, SIZE, SIZE, 14);
    context.clip();
    const scale = Math.max(SIZE / image.naturalWidth, SIZE / image.naturalHeight);
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    context.drawImage(image, (SIZE - width) / 2, (SIZE - height) / 2, width, height);
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

function setIcon(href: string): void {
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    document.head.appendChild(link);
  }
  link.type = href.startsWith("data:image/png") ? "image/png" : "image/svg+xml";
  if (link.href !== href) link.href = href;
}

/** The tab's title and icon for a workspace's pages; the app's again when they go. */
export function useWorkspaceTab(workspace: { name: string; color?: string | null; logo?: string | null }): void {
  const { name, color, logo } = workspace;
  useEffect(() => {
    document.title = tabTitle(name);
    setIcon(letterIcon(name, color));
    let current = true;
    if (logo) {
      void logoIcon(logo).then((icon) => {
        if (current && icon) setIcon(icon);
      });
    }
    return () => {
      current = false;
      document.title = APP_TITLE;
      setIcon(APP_ICON);
    };
  }, [name, color, logo]);
}

/** A page outside any workspace: its own title, the app's icon. */
export function usePageTitle(title: string): void {
  useEffect(() => {
    document.title = title;
    setIcon(APP_ICON);
    return () => {
      document.title = APP_TITLE;
    };
  }, [title]);
}
