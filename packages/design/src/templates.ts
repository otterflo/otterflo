// Templates and preset sizes (contracts/design.md, "Making a design"). Templates style with the
// role variables (--brand-primary, --brand-font-display…), each with a fallback, so they work with
// any kit, or none.
import { newUniqueId } from "./ids.js";
import { ARTBOARD_GAP, assetMediaType, isAssetName } from "./limits.js";
import { sanitizeArtboard } from "./sanitize.js";
import type { BrandKit, MadeTemplate, Preset, Template, TemplateArtboard } from "./types.js";

export const PRESETS: Readonly<Record<string, Preset>> = Object.fromEntries(
  (
    [
      ["instagram-post", "Instagram post", 1080, 1080],
      ["linkedin-post", "LinkedIn post", 1200, 627],
      ["story", "Story", 1080, 1920],
      ["letter", "Letter", 1275, 1650],
      ["slide-title", "Title slide", 1920, 1080],
      ["slide-content", "Content slide", 1920, 1080],
      ["banner", "Banner", 728, 90],
      ["square", "Square", 300, 250],
      ["skyscraper", "Skyscraper", 160, 600],
      ["email-header-light", "Email header, light", 600, 200],
      ["email-header-dark", "Email header, dark", 600, 200],
      ["blank", "Blank", 1080, 1080],
    ] as const
  ).map(([id, name, width, height]) => [id, { id, name, width, height }]),
);

export const TEMPLATES: readonly Template[] = [
  { id: "social-posts", name: "Social posts", description: "Instagram, LinkedIn, Story", presets: ["instagram-post", "linkedin-post", "story"] },
  { id: "one-pager", name: "One-pager", description: "Letter, live data ready", presets: ["letter"] },
  { id: "slide-deck", name: "Slide deck", description: "16:9, title and content", presets: ["slide-title", "slide-content"] },
  { id: "ad-set", name: "Ad set", description: "Banner, square, skyscraper", presets: ["banner", "square", "skyscraper"] },
  { id: "email-header", name: "Email header", description: "600 wide, light and dark", presets: ["email-header-light", "email-header-dark"] },
  { id: "blank", name: "Blank", description: "Brand kit still applies", presets: ["blank"] },
];

const PRIMARY = "var(--brand-primary, #4338CA)";
const ACCENT = "var(--brand-accent, #34D399)";
const INK = "var(--brand-text, #14142B)";
const PAPER = "var(--brand-background, #FFFFFF)";
const MUTED = "var(--brand-muted, #EEF0FF)";
const DISPLAY = "var(--brand-font-display, var(--brand-font-body, sans-serif))";
const BODY = "var(--brand-font-body, sans-serif)";
const WHITE = "#FFFFFF";

const escapeText = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttribute = (text: string) => escapeText(text).replace(/"/g, "&quot;");

interface Look {
  /** The logo slot: the kit's first logo, or a wordmark in the kit's name. `size` is its height in px. */
  logo(size: number, onDark: boolean): string;
}

function looks(kit: BrandKit | null | undefined, asset: string | null): Look {
  const brand = escapeText(kit?.name?.trim() || "Your brand");
  return {
    logo(size, onDark) {
      if (asset) {
        return `<img data-name="Logo" src="../assets/${escapeAttribute(asset)}" alt="${escapeAttribute(kit?.name?.trim() || "Logo")}" style="height: ${size}px; width: auto; max-width: ${size * 5}px; object-fit: contain;">`;
      }
      const mark = Math.round(size * 0.8);
      return (
        `<div data-name="Logo" style="display: flex; align-items: center; gap: ${Math.round(size * 0.3)}px;">` +
        `<div data-name="Mark" style="width: ${mark}px; height: ${mark}px; border-radius: ${Math.round(mark * 0.3)}px; background: ${ACCENT};"></div>` +
        `<div data-name="Wordmark" style="font-family: ${DISPLAY}; font-size: ${Math.round(size * 0.62)}px; font-weight: 700; letter-spacing: -0.01em; color: ${onDark ? WHITE : INK};">${brand}</div>` +
        `</div>`
      );
    },
  };
}

const root = (preset: Preset, style: string, inner: string) =>
  `<div data-artboard data-name="${preset.name}" data-preset="${preset.id}" style="width: ${preset.width}px; height: ${preset.height}px; position: relative; overflow: hidden; box-sizing: border-box; ${style}">${inner}</div>`;

const text = (name: string, tag: string, style: string, content: string) => `<${tag} data-name="${name}" style="margin: 0; ${style}">${content}</${tag}>`;

const pill = (style: string, label: string, size: number, padY: number, padX: number) =>
  `<div data-name="CTA" style="align-self: flex-start; padding: ${padY}px ${padX}px; border-radius: 9999px; font-family: ${BODY}; font-size: ${size}px; line-height: ${Math.round(size * 1.2)}px; font-weight: 700; ${style}">${label}</div>`;

const leaf = (name: string, style: string) => `<div data-name="${name}" style="position: absolute; border-radius: 0 100% 0 100%; ${style}"></div>`;

const ARTBOARDS: Record<string, (preset: Preset, look: Look) => string> = {
  "instagram-post": (p, look) =>
    root(
      p,
      `display: flex; flex-direction: column; justify-content: space-between; padding: 88px; background: ${PRIMARY};`,
      look.logo(64, true) +
        `<div data-name="Copy" style="position: relative; z-index: 1; display: flex; flex-direction: column; gap: 28px; max-width: 660px;">` +
        text("Eyebrow", "p", `font-family: ${BODY}; font-size: 26px; line-height: 32px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: ${ACCENT};`, "Announcing") +
        text("Headline", "h1", `font-family: ${DISPLAY}; font-size: 104px; line-height: 104px; font-weight: 700; letter-spacing: -0.02em; color: ${WHITE};`, "Say the one thing that matters.") +
        text("Subhead", "p", `font-family: ${BODY}; font-size: 34px; line-height: 46px; color: ${WHITE}; opacity: 0.84;`, "One or two lines that back it up, in your own voice.") +
        pill(`margin-top: 12px; background: ${ACCENT}; color: ${INK};`, "Learn more", 30, 22, 44) +
        `</div>` +
        leaf("Leaf", `right: -150px; bottom: -170px; width: 560px; height: 560px; background: ${ACCENT}; transform: rotate(-12deg);`) +
        leaf("Leaf, small", `right: 170px; bottom: -250px; width: 360px; height: 360px; background: ${ACCENT}; opacity: 0.5; transform: rotate(28deg);`) +
        `<div data-name="Dot" style="position: absolute; right: 330px; bottom: 380px; width: 64px; height: 64px; border-radius: 9999px; background: ${MUTED};"></div>`,
    ),
  "linkedin-post": (p, look) =>
    root(
      p,
      `display: flex; align-items: center; gap: 64px; padding: 72px; background: ${PAPER};`,
      `<div data-name="Copy" style="flex: 1; display: flex; flex-direction: column; gap: 22px;">` +
        look.logo(44, false) +
        text("Headline", "h1", `margin-top: 18px; font-family: ${DISPLAY}; font-size: 64px; line-height: 68px; font-weight: 700; letter-spacing: -0.02em; color: ${INK};`, "Say the one thing that matters.") +
        text("Subhead", "p", `font-family: ${BODY}; font-size: 26px; line-height: 36px; color: ${INK}; opacity: 0.72;`, "One or two lines that back it up, in your own voice.") +
        pill(`margin-top: 10px; background: ${PRIMARY}; color: ${WHITE};`, "Learn more", 22, 16, 32) +
        `</div>` +
        `<div data-name="Panel" style="position: relative; overflow: hidden; flex-shrink: 0; width: 420px; height: 460px; border-radius: 32px; background: ${PRIMARY};">` +
        leaf("Leaf", `left: 90px; top: 150px; width: 380px; height: 380px; background: ${ACCENT}; transform: rotate(-10deg);`) +
        leaf("Leaf, small", `left: -60px; top: 280px; width: 240px; height: 240px; background: ${ACCENT}; opacity: 0.5; transform: rotate(30deg);`) +
        `<div data-name="Dot" style="position: absolute; left: 64px; top: 64px; width: 56px; height: 56px; border-radius: 9999px; background: ${MUTED};"></div>` +
        `</div>`,
    ),
  story: (p, look) =>
    root(
      p,
      `display: flex; flex-direction: column; gap: 40px; padding: 120px 96px; background: ${MUTED};`,
      look.logo(64, false) +
        `<div data-name="Copy" style="margin-top: 160px; display: flex; flex-direction: column; gap: 36px;">` +
        text("Eyebrow", "p", `font-family: ${BODY}; font-size: 30px; line-height: 36px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: ${PRIMARY};`, "Coming soon") +
        text("Headline", "h1", `font-family: ${DISPLAY}; font-size: 150px; line-height: 148px; font-weight: 700; letter-spacing: -0.03em; color: ${PRIMARY};`, "Big news, told simply.") +
        text("Subhead", "p", `font-family: ${BODY}; font-size: 44px; line-height: 58px; color: ${INK};`, "A line or two that makes people swipe up.") +
        pill(`margin-top: 16px; background: ${PRIMARY}; color: ${WHITE};`, "See what's new", 36, 26, 52) +
        `</div>` +
        leaf("Leaf", `left: -120px; bottom: -220px; width: 760px; height: 760px; background: ${ACCENT}; transform: rotate(-18deg);`) +
        leaf("Leaf, small", `right: -140px; bottom: -120px; width: 520px; height: 520px; background: ${ACCENT}; opacity: 0.55; transform: rotate(22deg);`) +
        `<div data-name="Dot" style="position: absolute; right: 230px; bottom: 640px; width: 96px; height: 96px; border-radius: 9999px; background: ${PRIMARY};"></div>`,
    ),
  letter: (p, look) =>
    root(
      p,
      `display: flex; flex-direction: column; gap: 48px; padding: 104px 112px; background: ${PAPER};`,
      `<div data-name="Header" style="display: flex; align-items: center; justify-content: space-between;">` +
        look.logo(48, false) +
        text("Date", "p", `font-family: ${BODY}; font-size: 20px; line-height: 28px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: ${PRIMARY};`, "Quarterly update") +
        `</div>` +
        `<div data-name="Intro" style="display: flex; flex-direction: column; gap: 24px; margin-top: 40px;">` +
        text("Headline", "h1", `font-family: ${DISPLAY}; font-size: 88px; line-height: 92px; font-weight: 700; letter-spacing: -0.02em; color: ${INK};`, "A good quarter, and what comes next.") +
        text("Subhead", "p", `max-width: 860px; font-family: ${BODY}; font-size: 30px; line-height: 42px; color: ${INK}; opacity: 0.72;`, "The short version, for people who read only this far.") +
        `</div>` +
        `<div data-name="Rule" style="width: 120px; height: 6px; border-radius: 9999px; background: ${ACCENT};"></div>` +
        `<div data-name="Body" style="display: flex; gap: 56px;">` +
        text("Column 1", "p", `flex: 1; font-family: ${BODY}; font-size: 22px; line-height: 34px; color: ${INK};`, "Start with what changed and why it matters to the reader. Keep each paragraph to one idea, and let the numbers below carry the proof.") +
        text("Column 2", "p", `flex: 1; font-family: ${BODY}; font-size: 22px; line-height: 34px; color: ${INK};`, "Close with what happens next: dates, owners and the one thing you need from the people reading this.") +
        `</div>` +
        `<div data-name="Live data card" style="display: flex; flex-direction: column; gap: 20px; padding: 40px; border-radius: 28px; background: ${MUTED};">` +
        text("Chart title", "p", `font-family: ${BODY}; font-size: 22px; line-height: 28px; font-weight: 700; color: ${INK};`, "Revenue by plan") +
        `<div data-name="Live data" style="height: 300px; display: flex; align-items: center; justify-content: center; border-radius: 18px; border: 2px dashed ${PRIMARY}; font-family: ${BODY}; font-size: 22px; line-height: 28px; color: ${PRIMARY};">Live data: bind a query to this frame</div>` +
        `</div>` +
        `<div data-name="Footer" style="margin-top: auto; display: flex; align-items: center; justify-content: space-between;">` +
        pill(`background: ${PRIMARY}; color: ${WHITE};`, "Read the full report", 22, 18, 36) +
        text("Sign-off", "p", `font-family: ${BODY}; font-size: 20px; line-height: 28px; color: ${INK}; opacity: 0.6;`, "Questions? Reply to this letter.") +
        `</div>`,
    ),
  "slide-title": (p, look) =>
    root(
      p,
      `display: flex; flex-direction: column; justify-content: space-between; padding: 128px 144px; background: ${PRIMARY};`,
      look.logo(64, true) +
        `<div data-name="Title block" style="position: relative; z-index: 1; display: flex; flex-direction: column; gap: 36px; max-width: 1180px;">` +
        text("Title", "h1", `font-family: ${DISPLAY}; font-size: 152px; line-height: 152px; font-weight: 700; letter-spacing: -0.03em; color: ${WHITE};`, "The title of this talk") +
        text("Subtitle", "p", `font-family: ${BODY}; font-size: 44px; line-height: 58px; color: ${WHITE}; opacity: 0.84;`, "A subtitle that says what people will leave with") +
        `</div>` +
        text("Presenter", "p", `position: relative; z-index: 1; font-family: ${BODY}; font-size: 30px; line-height: 38px; font-weight: 600; color: ${ACCENT};`, "Presenter name · Date") +
        leaf("Leaf", `right: -160px; bottom: -240px; width: 820px; height: 820px; background: ${ACCENT}; transform: rotate(-14deg);`) +
        `<div data-name="Dot" style="position: absolute; right: 560px; top: 200px; width: 120px; height: 120px; border-radius: 9999px; background: ${MUTED};"></div>`,
    ),
  "slide-content": (p, look) => {
    const point = (n: number, heading: string, body: string) =>
      `<div data-name="Point ${n}" style="flex: 1; display: flex; flex-direction: column; gap: 20px; padding-top: 32px; border-top: 4px solid ${PRIMARY};">` +
      text("Number", "p", `font-family: ${DISPLAY}; font-size: 56px; line-height: 60px; font-weight: 700; color: ${PRIMARY};`, `0${n}`) +
      text("Heading", "h2", `font-family: ${DISPLAY}; font-size: 44px; line-height: 52px; font-weight: 700; color: ${INK};`, heading) +
      text("Body", "p", `font-family: ${BODY}; font-size: 28px; line-height: 40px; color: ${INK}; opacity: 0.75;`, body) +
      `</div>`;
    return root(
      p,
      `display: flex; flex-direction: column; gap: 88px; padding: 112px 144px; background: ${PAPER};`,
      text("Title", "h1", `font-family: ${DISPLAY}; font-size: 88px; line-height: 96px; font-weight: 700; letter-spacing: -0.02em; color: ${INK};`, "Three things to remember") +
        `<div data-name="Points" style="display: flex; gap: 72px;">` +
        point(1, "The first idea", "One sentence that explains it, with the detail people need.") +
        point(2, "The second idea", "Keep each point short enough to read from the back of the room.") +
        point(3, "The third idea", "End on the one people should act on.") +
        `</div>` +
        `<div data-name="Footer" style="margin-top: auto; display: flex; align-items: center; justify-content: space-between;">` +
        look.logo(40, false) +
        text("Page", "p", `font-family: ${BODY}; font-size: 24px; line-height: 30px; color: ${INK}; opacity: 0.5;`, "2") +
        `</div>`,
    );
  },
  banner: (p, look) =>
    root(
      p,
      `display: flex; align-items: center; gap: 24px; padding: 0 24px; background: ${PRIMARY};`,
      look.logo(30, true) +
        text("Headline", "p", `flex: 1; font-family: ${DISPLAY}; font-size: 26px; line-height: 30px; font-weight: 700; letter-spacing: -0.01em; color: ${WHITE};`, "Say the one thing that matters.") +
        pill(`align-self: center; background: ${ACCENT}; color: ${INK};`, "Learn more", 16, 10, 20),
    ),
  square: (p, look) =>
    root(
      p,
      `display: flex; flex-direction: column; justify-content: space-between; padding: 24px; background: ${PRIMARY};`,
      look.logo(24, true) +
        `<div data-name="Copy" style="position: relative; z-index: 1; display: flex; flex-direction: column; gap: 14px;">` +
        text("Headline", "p", `font-family: ${DISPLAY}; font-size: 30px; line-height: 32px; font-weight: 700; letter-spacing: -0.02em; color: ${WHITE};`, "Say the one thing that matters.") +
        pill(`background: ${ACCENT}; color: ${INK};`, "Learn more", 14, 9, 18) +
        `</div>` +
        leaf("Leaf", `right: -50px; bottom: -60px; width: 150px; height: 150px; background: ${ACCENT}; opacity: 0.9; transform: rotate(-12deg);`),
    ),
  skyscraper: (p, look) =>
    root(
      p,
      `display: flex; flex-direction: column; gap: 18px; padding: 24px 18px; background: ${PRIMARY};`,
      look.logo(22, true) +
        text("Headline", "p", `margin-top: 28px; font-family: ${DISPLAY}; font-size: 28px; line-height: 30px; font-weight: 700; letter-spacing: -0.02em; color: ${WHITE};`, "Say the one thing that matters.") +
        text("Subhead", "p", `font-family: ${BODY}; font-size: 15px; line-height: 21px; color: ${WHITE}; opacity: 0.84;`, "A line that backs it up.") +
        pill(`background: ${ACCENT}; color: ${INK};`, "Learn more", 14, 9, 16) +
        leaf("Leaf", `left: -30px; bottom: -70px; width: 210px; height: 210px; background: ${ACCENT}; transform: rotate(-14deg);`) +
        `<div data-name="Dot" style="position: absolute; right: 22px; bottom: 170px; width: 28px; height: 28px; border-radius: 9999px; background: ${MUTED};"></div>`,
    ),
  "email-header-light": (p, look) =>
    root(
      p,
      `display: flex; align-items: center; padding: 32px 40px; background: ${PAPER}; border-bottom: 6px solid ${PRIMARY};`,
      `<div data-name="Copy" style="position: relative; z-index: 1; display: flex; flex-direction: column; gap: 10px; max-width: 380px;">` +
        look.logo(28, false) +
        text("Headline", "h1", `margin-top: 8px; font-family: ${DISPLAY}; font-size: 32px; line-height: 36px; font-weight: 700; letter-spacing: -0.02em; color: ${INK};`, "This month, in short") +
        text("Subhead", "p", `font-family: ${BODY}; font-size: 16px; line-height: 22px; color: ${INK}; opacity: 0.7;`, "What's new, what's next and one thing to try.") +
        `</div>` +
        leaf("Leaf", `right: -30px; top: 30px; width: 190px; height: 190px; background: ${ACCENT}; transform: rotate(-10deg);`) +
        `<div data-name="Dot" style="position: absolute; right: 150px; top: 36px; width: 32px; height: 32px; border-radius: 9999px; background: ${PRIMARY};"></div>`,
    ),
  "email-header-dark": (p, look) =>
    root(
      p,
      `display: flex; align-items: center; padding: 32px 40px; background: ${INK};`,
      `<div data-name="Copy" style="position: relative; z-index: 1; display: flex; flex-direction: column; gap: 10px; max-width: 380px;">` +
        look.logo(28, true) +
        text("Headline", "h1", `margin-top: 8px; font-family: ${DISPLAY}; font-size: 32px; line-height: 36px; font-weight: 700; letter-spacing: -0.02em; color: ${WHITE};`, "This month, in short") +
        text("Subhead", "p", `font-family: ${BODY}; font-size: 16px; line-height: 22px; color: ${WHITE}; opacity: 0.75;`, "What's new, what's next and one thing to try.") +
        `</div>` +
        leaf("Leaf", `right: -30px; top: 30px; width: 190px; height: 190px; background: ${PRIMARY}; transform: rotate(-10deg);`) +
        `<div data-name="Dot" style="position: absolute; right: 150px; top: 36px; width: 32px; height: 32px; border-radius: 9999px; background: ${ACCENT};"></div>`,
    ),
  blank: (p) => root(p, `background: ${PAPER};`, ""),
};

/** The kit's first logo, when it can be an asset (by its file name): the file to copy, and its name in `assets/`. */
export function kitLogo(kit: BrandKit | null | undefined): { name: string; kitFile: string } | null {
  const file = kit?.logos[0];
  const name = file?.split("/").pop();
  if (!file || !name || !isAssetName(name) || !assetMediaType(name)) return null;
  return { name, kitFile: file };
}

/** An artboard of a preset size, empty but for its background; its HTML has a fresh id. */
export function makeArtboard(presetId: string, options: { id?: string; name?: string; x?: number; y?: number } = {}): TemplateArtboard {
  const preset = PRESETS[presetId];
  if (!preset) throw new Error(`No preset "${presetId}". Presets: ${Object.keys(PRESETS).join(", ")}.`);
  const id = options.id ?? newUniqueId(8, new Set());
  const html = root({ ...preset, name: escapeAttribute(options.name ?? preset.name) }, `background: ${PAPER};`, "").replace(
    "<div data-artboard",
    `<div data-artboard data-x="${Math.round(options.x ?? 0)}" data-y="${Math.round(options.y ?? 0)}"`,
  );
  return { id, name: options.name ?? preset.name, preset: preset.id, width: preset.width, height: preset.height, html: sanitizeArtboard(html, { id, ids: "fresh" }).html };
}

/**
 * A template's artboards, side by side 120 px apart, each with fresh ids, styled with the role
 * variables. The logo slot holds the kit's first logo (`assets` says which kit file to copy into
 * the design's `assets/`), or a wordmark in the kit's name.
 */
export function makeTemplate(id: string, kit?: BrandKit | null): MadeTemplate {
  const template = TEMPLATES.find((t) => t.id === id);
  if (!template) throw new Error(`No template "${id}". Templates: ${TEMPLATES.map((t) => t.id).join(", ")}.`);
  const logo = kitLogo(kit);
  const look = looks(kit, logo?.name ?? null);
  const taken = new Set<string>();
  let x = 0;
  const artboards = template.presets.map((presetId) => {
    const preset = PRESETS[presetId]!;
    const artboardId = newUniqueId(8, taken);
    const html = ARTBOARDS[presetId]!(preset, look).replace("<div data-artboard", `<div data-artboard data-x="${x}" data-y="0"`);
    x += preset.width + ARTBOARD_GAP;
    return {
      id: artboardId,
      name: preset.name,
      preset: preset.id,
      width: preset.width,
      height: preset.height,
      html: sanitizeArtboard(html, { id: artboardId, ids: "fresh" }).html,
    };
  });
  return { artboards, assets: logo && template.id !== "blank" ? [logo] : [] };
}
