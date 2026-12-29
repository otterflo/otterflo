import { describe, expect, it } from "vitest";

// The stylesheet and the code as text. Read from disk: the test runner hands CSS imports over empty.
const fs = "node:fs";
const { readFileSync, readdirSync } = (await import(/* @vite-ignore */ fs)) as {
  readFileSync: (path: URL, encoding: "utf8") => string;
  readdirSync: (path: URL, options: { recursive: true }) => string[];
};
const kit = new URL("../../../../packages/ui/src/", import.meta.url);
const app = new URL("../", import.meta.url);
const code = (folder: URL) =>
  readdirSync(folder, { recursive: true })
    .filter((path) => /\.tsx?$/.test(path) && !path.includes("__tests__"))
    .map((path) => ({ path, source: readFileSync(new URL(path, folder), "utf8") }));

const stylesheet = (path: URL) => readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const css = stylesheet(new URL("styles/globals.css", kit));

/** Every rule as its selector and what it sets. */
const rules = [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
  selector: selector!.trim().replace(/\s+/g, " "),
  sets: new Map([...body!.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name!, value!.trim()])),
}));
const setBy = (selector: string) => rules.find((rule) => rule.selector === selector)?.sets ?? new Map<string, string>();
const names = (sets: Map<string, string>) => [...sets.keys()].sort();

/** Everything between the braces of `@layer base` or `@media (…)`. */
function inside(rule: string, sheet = css): string {
  const start = sheet.indexOf("{", sheet.indexOf(rule)) + 1;
  let end = start;
  for (let open = 1; open > 0 && end < sheet.length; end += 1) open += sheet[end] === "{" ? 1 : sheet[end] === "}" ? -1 : 0;
  return sheet.slice(start, end - 1);
}

/** What high contrast changes, in order: each selector, without what it leaves out, and what it sets. */
const highContrast = (sheet = css) =>
  [...inside("@media (forced-colors: active)", sheet).replace(/\s+/g, " ").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
    selector: selector!.trim(),
    marks: selector!.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, ""),
    sets: body!.trim(),
  }));
/** What is set on a mark: `.bg-tint` alone, not `.bg-tint-foreground`. */
const setOn = (mark: string, sheet = css) =>
  highContrast(sheet)
    .filter(({ marks }) => marks.split(mark).slice(1).some((rest) => !/^[\w-]/.test(rest)))
    .map(({ sets }) => sets);

const light = setBy(":root, .light");
const dark = setBy(".dark");
/** What lies on a card, a menu or a field in dark: the one rule that moves a few names up with them. */
const RAISED = ".dark :where(.bg-card, .bg-popover, .bg-field):not(:where(.dark .light *))";
const raised = setBy(RAISED);

/** Every place a color can be read in. Raised surfaces in light have the page's own values. */
const palette = { light, dark: new Map([...light, ...dark]), "dark, raised": new Map([...light, ...dark, ...raised]) };
type Mode = keyof typeof palette;
const MODES = Object.keys(palette) as Mode[];

function hex(mode: Mode, name: string): string {
  const value = palette[mode].get(`--${name}`);
  const alias = /^var\(--([\w-]+)\)$/.exec(value ?? "")?.[1];
  if (alias) return hex(mode, alias);
  if (!/^#[0-9a-f]{6}$/i.test(value ?? "")) throw new Error(`--${name} is ${value} in ${mode}: not a plain color`);
  return value!;
}

type Rgb = [number, number, number];
const rgb = (color: string) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)) as Rgb;
/** A color laid over another at a share: `bg-warning/8`, `opacity-60`. */
const over = (top: Rgb, share: number, ground: Rgb) => top.map((part, at) => part * share + ground[at]! * (1 - share)) as Rgb;

function luminance(color: Rgb): number {
  const [r, g, b] = color.map((part) => (part / 255 <= 0.04045 ? part / 255 / 12.92 : ((part / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function ratio(a: Rgb, b: Rgb): number {
  const [low, high] = [luminance(a), luminance(b)].sort((one, other) => one - other);
  return (high! + 0.05) / (low! + 0.05);
}

/** The pairs under `least`, as "light: --a on --b is 4.31". */
function tooFaint(pairs: Array<[mark: string, ground: string]>, least: number): string[] {
  return MODES.flatMap((mode) =>
    pairs.flatMap(([mark, ground]) => {
      const is = ratio(rgb(hex(mode, mark)), rgb(hex(mode, ground)));
      return is < least ? [`${mode}: --${mark} on --${ground} is ${is.toFixed(2)}`] : [];
    }),
  );
}

const pairs = (marks: string[], grounds: string[]) => marks.flatMap((mark) => grounds.map((ground): [string, string] => [mark, ground]));

/** Where text sits: the page, the side panel, raised surfaces, a message, quiet fills and hovered rows. */
const GROUNDS = ["background", "sidebar", "card", "popover", "field", "subtle", "muted", "accent", "sidebar-accent", "code-tabs"];
const SELECTED = ["selected", "selected-hover", "selected-row", "selected-row-hover"];

/** What doesn't change between light and dark: type, sizes, and the square of a company without a logo. */
const ONE_VALUE = /^--(font-|code-(size|leading)$|radius$|team-indigo$)/;

describe("the colors (docs/design.md, Color)", () => {
  it("sets the same names in light and dark, so no light value is left over in dark", () => {
    expect(dark.size).toBeGreaterThan(90);
    expect(names(dark)).toEqual(names(light).filter((name) => !ONE_VALUE.test(name)));
  });

  it("takes a value from light, from dark or from what's raised, and from nowhere else", () => {
    // `faded` starts its quiet text from the text color, or it would fade twice.
    const places = [":root, .light", ".dark", RAISED, "@utility faded"];
    const elsewhere = rules.filter(({ selector, sets }) => !places.includes(selector) && names(sets).some((name) => name.startsWith("--") && dark.has(name)));
    expect(elsewhere.map(({ selector }) => selector)).toEqual([]);
  });

  it("gives every color and shadow a Tailwind name, and has a value behind each", () => {
    const utilities = [...setBy("@theme inline")].filter(([name]) => /^--(color|shadow)-/.test(name));
    const wanted = names(dark)
      // The ground of the pages outside a workspace is a picture: `bg-(image:--guest)`.
      .filter((name) => name.startsWith("--") && name !== "--guest")
      .map((name) => (name.endsWith("-shadow") ? `--shadow-${name.slice(2, -7)}: var(${name})` : `--color-${name.slice(2)}: var(${name})`));
    expect(utilities.map(([name, value]) => `${name}: ${value}`).sort()).toEqual(wanted.sort());
  });

  it("has a color behind every class that asks for one", () => {
    // What the same classes say besides a color: a side, a style, a size, an alignment.
    const OTHER =
      /^(transparent|current|inherit|white|black|none|inset|solid|dashed|dotted|double|hidden|collapse|separate|radius|left|right|center|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip|base|xl|cover|contain|[xytrblse]-\d+|(clip|origin|offset|spacing|linear|radial|conic|blend)-[\w-]+)$/;
    const known = new Set([...css.matchAll(/(?:--color|--text|@utility text)-([\w-]+?)(?:--line-height)?(?=:| \{)/g)].map(([, name]) => name!));
    const missing = [...code(app), ...code(kit)].flatMap(({ path, source }) =>
      [...source.matchAll(/["'`]([^"'`\n]*)["'`]/g)]
        .flatMap(([, list]) => list!.split(/\s+/))
        .filter((each) => {
          const name = /^(?:\S*:)?(?:bg|fill|stroke|text|border|ring)-(?:[xytrblse]-)?([a-z][\w-]+)(?:\/[\d.]+)?$/.exec(each)?.[1];
          return name !== undefined && !known.has(name) && !OTHER.test(name);
        })
        .map((each) => `${path}: ${each}`),
    );
    expect(missing).toEqual([]);
  });

  it("moves what lies on a raised surface up with it in dark, one step lighter than on the page", () => {
    expect(names(raised)).toContain("--border");
    for (const name of names(raised)) {
      const [there, here] = (["dark", "dark, raised"] as const).map((mode) => luminance(rgb(hex(mode, name.slice(2)))));
      expect(here, name).toBeGreaterThan(there!);
    }
  });

  it("lets a card with a theme class of its own keep that theme's colors", () => {
    // `.light` and `.dark` set their names outside every layer, so they win over a rule in this one.
    expect(inside("@layer base").replace(/\s+/g, " ")).toContain(`${RAISED} {`);
  });

  it("are the only ones in the shared components", () => {
    // Icons, logos and the otter are pictures with colors of their own. A slider's thumb is white in both modes.
    const PICTURES = /^(workspace-icon|tool-tile|otter-[\w-]+)\.tsx$/;
    const written = code(new URL("components/", kit))
      .filter(({ path }) => !PICTURES.test(path))
      .flatMap(({ path, source }) =>
        [...source.matchAll(/#[\da-f]{3,8}\b|\b(rgb|hsl|oklch|oklab)a?\(|\b(bg|text|border|ring|fill|stroke|from|via|to|shadow)-(white|black)\b/gi)].map(([color]) => `${path}: ${color}`),
      );
    expect(written).toEqual(["slider.tsx: bg-white"]);
  });

  it("are the only ones in the app's classes, but for what has colors of its own", () => {
    const OWN = [
      "features/design/", // People's designs, and the canvas they lie on.
      "features/runners/setup-block.tsx", // Commands to copy.
      "features/machines/sign-in-terminal.tsx", // A terminal.
      "features/live/faces.tsx", // White on a person's color, and on a company's.
      "features/live/doc-presence.tsx",
      "features/settings/invite-page.tsx",
      "shell/workspace-avatar.tsx",
      "features/github/github-bits.tsx", // Other companies' logos and colors, and what they sent.
      "features/github/repo-view.tsx",
      "features/github/pull/bits.tsx",
      "features/lookups/platform-logos.tsx",
      "features/plugins/provider-tile.tsx",
      "features/plugins/email-html.tsx",
      "features/settings/cloud-models.ts",
      "features/settings/models-page.tsx",
      "lib/agents/agent-logo.tsx",
      "features/desktop/claude-code-actions.tsx", // Drawings of other apps' windows, and the Mac's own buttons.
      "shell/window-chrome.tsx",
      "shell/first-light-gallery.tsx", // A development page.
    ];
    const COLOR = "(?:bg|text|border|ring|fill|stroke|from|via|to|outline|divide|caret|decoration)-(?:[xytrblse]-)?";
    const written = new RegExp(`^(?:\\S*:)?${COLOR}(?:white|black|\\[(?:#|rgb|hsl|okl))`);
    const onlyInDark = new RegExp(`^(?:\\S*:)?dark:(?:\\S*:)?${COLOR}`);
    const found = code(app)
      .filter(({ path }) => !OWN.some((own) => path.startsWith(own)))
      .flatMap(({ path, source }) =>
        [...source.matchAll(/["'`]([^"'`\n]*)["'`]/g)]
          .flatMap(([, list]) => list!.split(/\s+/))
          .filter((each) => written.test(each) || onlyInDark.test(each))
          .map((each) => `${path}: ${each}`),
      );
    expect(found).toEqual([]);
  });
});

describe("contrast, in light, in dark and on dark's raised surfaces", () => {
  it("keeps every fill's own text at 4.5:1, hovered too", () => {
    const own = names(dark)
      .map((name) => name.slice(2))
      .filter((text) => text.endsWith("-foreground"))
      .flatMap((text): Array<[string, string]> => {
        // An agent's text sits on the agent's tint.
        const fill = { "agent-foreground": "agent-tint" }[text] ?? text.replace(/-foreground$/, "");
        return [fill, `${fill}-hover`].filter((ground) => palette.light.has(`--${ground}`)).map((ground) => [text, ground]);
      });
    expect(own.length).toBeGreaterThan(20);
    expect(tooFaint(own, 4.5)).toEqual([]);
  });

  it("keeps text, links and status words at 4.5:1 on every ground, hovered and selected rows too", () => {
    expect(tooFaint(pairs(["foreground", "muted-foreground", "link", "primary", "destructive", "success", "warning", "important"], [...GROUNDS, ...SELECTED]), 4.5)).toEqual([]);
    // "+ New" is never on a selected row.
    expect(tooFaint(pairs(["action"], GROUNDS), 4.5)).toEqual([]);
    // A line's number is only ever on the page or on a card.
    expect(tooFaint(pairs(["line-number"], ["background", "card"]), 4.5)).toEqual([]);
  });

  it("keeps what is written around a sheet outside a workspace at 4.5:1, from the top of its ground to the bottom", () => {
    // The way back, the lines under the sheet and their links. The sheet itself is a card.
    for (const mode of ["light", "dark"] as const) {
      const grounds = [...palette[mode].get("--guest")!.matchAll(/#[0-9a-f]{6}/gi)].map(([color]) => color);
      expect(grounds.length).toBeGreaterThan(1);
      for (const ground of grounds) for (const text of ["foreground", "muted-foreground", "link"]) expect(ratio(rgb(hex(mode, text)), rgb(ground)), `--${text} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps callouts, tags, notes and changed lines at 4.5:1", () => {
    const fills = names(dark).filter((name) => /^--(callout|tag|diff)-(?!.*-foreground$)/.test(name));
    expect(
      tooFaint(
        [
          ...pairs(["foreground"], fills.map((name) => name.slice(2))),
          ["link", "callout-note"],
          ["success", "callout-tip"],
          ["important", "callout-important"],
          ["warning", "callout-warning"],
          ["destructive", "callout-caution"],
          ["muted-foreground", "tint"],
          // The number and the sign before a changed line take the tag's text color.
          ["tag-green-foreground", "diff-added"],
          ["tag-red-foreground", "diff-removed"],
          ["muted-foreground", "diff-heading"],
          // Known words, text and numbers in code, and its comments.
          ...pairs(["code-keyword", "code-value", "muted-foreground"], ["background", "card", "diff-added", "diff-removed"]),
        ],
        4.5,
      ),
    ).toEqual([]);
  });

  it("keeps every fill and text color that the code writes together at 4.5:1", () => {
    // Drawn only over something else: a checkbox's tick once the box is filled, a key in a tooltip or on a filled button.
    const ELSEWHERE = ["primary-foreground on field", "background/85 on background/14", "primary-foreground on primary-foreground/18"];
    const seen = new Set<string>();
    const faint = new Set<string>();
    for (const { path, source } of [...code(app), ...code(kit)]) {
      for (const [, list] of source.matchAll(/["'`]([^"'`\n]*\bbg-[^"'`\n]*)["'`]/g)) {
        const colors = new Map<string, { name: string; share: number }>();
        for (const each of list!.split(/\s+/)) {
          const [, when = "", what, name, share = "100"] = /^(?:(.*):)?(bg|text)-([a-z][a-z-]*)(?:\/([\d.]+))?$/.exec(each) ?? [];
          if (what && palette.light.has(`--${name}`)) colors.set(`${when} ${what}`, { name: name!, share: Number(share) });
        }
        for (const when of new Set([...colors.keys()].map((key) => key.split(" ")[0]!.replace(/^dark:?/, "")))) {
          for (const mode of MODES) {
            const inDark = when ? `dark:${when}` : "dark";
            const pick = (what: string) =>
              (mode === "light" ? undefined : colors.get(`${inDark} ${what}`)) ?? colors.get(`${when} ${what}`) ?? (mode === "light" ? undefined : colors.get(`dark ${what}`)) ?? colors.get(` ${what}`);
            const [fill, ink] = [pick("bg"), pick("text")];
            if (!fill || !ink) continue;
            const pair = [ink, fill].map(({ name, share }) => (share === 100 ? name : `${name}/${share}`)).join(" on ");
            seen.add(pair);
            if (ELSEWHERE.includes(pair)) continue;
            for (const ground of ["background", "sidebar", "card"]) {
              const under = over(rgb(hex(mode, fill.name)), fill.share / 100, rgb(hex(mode, ground)));
              const is = ratio(over(rgb(hex(mode, ink.name)), ink.share / 100, under), under);
              if (is < 4.5) faint.add(`${path}: ${pair} is ${is.toFixed(2)} on the ${ground} in ${mode}`);
            }
          }
        }
      }
    }
    expect(seen.size).toBeGreaterThan(80);
    expect([...faint]).toEqual([]);
  });

  it("keeps what is faded at 4.5:1: its quiet text starts from the text color", () => {
    const faded = setBy("@utility faded");
    expect(faded.get("--muted-foreground")).toBe("var(--foreground)");
    const share = parseInt(faded.get("opacity")!, 10) / 100;
    for (const mode of MODES) {
      for (const ground of GROUNDS) {
        const under = rgb(hex(mode, ground));
        expect(ratio(over(rgb(hex(mode, "foreground")), share, under), under), `${mode}, ${ground}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("asks for what an empty field wants in quiet text, not in the browser's half-faded ink", () => {
    expect(setBy("::placeholder").get("color")).toBe("var(--muted-foreground)");
  });

  it("keeps icons, dots, quiet marks and the main color at 3:1", () => {
    // `line-number` also draws what isn't started and the arrows between things.
    const icons = names(dark)
      .filter((name) => /^--(primary|link|line-number)$/.test(name))
      .map((name) => name.slice(2));
    expect(icons).toContain("primary");
    expect(tooFaint(pairs(icons, [...GROUNDS, ...SELECTED]), 3)).toEqual([]);
  });

  it("shows the busy sign in a button: it takes the button's text color, where its own is the main color", () => {
    // A button without content can't hold one: `<Button size="icon" … />`.
    const closed = /<Button\b(?:[^<>{}]|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*?\/>/g;
    const unseen = code(app).flatMap(({ path, source }) => {
      const text = source.replace(closed, "");
      return [...text.matchAll(/<Spinner\b[^>]*>/g)]
        .filter(({ index }) => text.lastIndexOf("<Button", index) > text.lastIndexOf("</Button>", index))
        .filter(([sign]) => !sign.includes('variant="current"'))
        .map(([sign]) => `${path}: ${sign}`);
    });
    expect(unseen).toEqual([]);
  });

  it("keeps the white words on a design's marks readable", () => {
    for (const mode of MODES) expect(ratio(rgb("#ffffff"), rgb(hex(mode, "design-mark")))).toBeGreaterThanOrEqual(4.5);
  });
});

describe("hover, selection and keyboard focus, in light, in dark and on dark's raised surfaces", () => {
  it("goes up in steps: the ground, the row pointed at, the selected one, and that one under the keyboard", () => {
    const steps = [
      ["background", "accent", "selected", "selected-hover"],
      ["sidebar", "sidebar-accent", "selected-row", "selected-row-hover"],
      // Hover still shows on a quiet fill.
      ["muted", "accent"],
    ];
    for (const mode of MODES) {
      for (const [from, ...up] of steps) {
        // The side panel is never on a raised surface.
        if (from === "sidebar" && mode === "dark, raised") continue;
        let last = from!;
        for (const next of up) {
          const [ground, before, now] = [from!, last, next].map((name) => rgb(hex(mode, name)));
          expect(ratio(now!, before!), `${mode}: --${next} after --${last}`).toBeGreaterThan(1.05);
          expect(ratio(now!, ground!), `${mode}: --${next} from --${from}`).toBeGreaterThan(ratio(before!, ground!));
          last = next;
        }
      }
    }
    // The last step comes by itself.
    for (const fill of ["selected", "selected-row"]) expect(setBy(`:where(.bg-${fill}):focus-visible`).get("background-color")).toBe(`var(--${fill}-hover)`);
  });

  it("draws what's picked in gray: blue is for information", () => {
    // Except the cells picked in a sheet and what's picked on a design, which carry their own marks.
    const MARKED = /(^|\/)(sheet-grid|canvas)\.tsx$/;
    const BLUE = "(?:bg-tint|bg-link|text-link|text-tint-foreground)\\b";
    const states = new RegExp(`(?:data-(?:active|selected|checked|pressed)|aria-(?:selected|checked|pressed|current\\S*)):${BLUE}`, "g");
    // `selected && "…"`, and `one === page ? "…" : "…"`, where the thing itself is the one that is open.
    const choices = new RegExp(`\\b(?:(?:selected|picked|chosen|checked|current)(?: ===? [\\w."]+)? (?:&&|\\?)|[\\w.]+ === [a-z][\\w.]* \\?) ["'\`][^"'\`\\n]*(?<=["'\`\\s])${BLUE}`, "g");
    const blue = code(app)
      .filter(({ path }) => !MARKED.test(path))
      .flatMap(({ path, source }) => [states, choices].flatMap((pattern) => [...source.matchAll(pattern)].map(([found]) => `${path}: ${found}`)));
    expect(blue).toEqual([]);
  });

  it("keeps a picked card a card: the page's gray is hardly lighter than the cards around it in dark", () => {
    // In one `cn()` the second fill takes the first away, and with it what moves a card's grays up. `[--card:var(--selected)]` doesn't.
    const lists = /\bcn\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/g;
    const fill = (name: string) => new RegExp(`(?<![\\w:/-])bg-(?:${name})(?![\\w/-])`);
    const lost = [...code(app), ...code(kit)].flatMap(({ path, source }) =>
      [...source.matchAll(lists)].filter(([, list]) => fill("card|popover|field").test(list!) && fill("selected").test(list!)).map(([, list]) => `${path}: ${list!.replace(/\s+/g, " ").trim().slice(0, 90)}`),
    );
    expect(lost).toEqual([]);
  });

  it("shows the keyboard on a picked card too, one step further in its tint", () => {
    // These two hold a radio of their own, and the third is the shared button: each shows it by itself.
    const SHOWN = /(^|\/)(no-access|billing-dialogs|plugin-editor)\.tsx$/;
    const still = code(app)
      .filter(({ path }) => !SHOWN.test(path))
      .flatMap(({ path, source }) =>
        [...source.matchAll(/["'`]([^"'`\n]*\bborder-primary bg-primary\/8\b[^"'`\n]*)["'`]/g)].filter(([, list]) => !/focus-visible\]?:bg-primary\/14/.test(list!)).map(([, list]) => `${path}: ${list}`),
      );
    expect(still).toEqual([]);
  });

  it("darkens a filled control one step, and draws a field's border at 3:1", () => {
    for (const mode of MODES) {
      for (const fill of ["primary", "secondary", "tint"]) expect(ratio(rgb(hex(mode, `${fill}-hover`)), rgb(hex(mode, fill))), `${mode}: ${fill}`).toBeGreaterThan(1.05);
      const ground = rgb(hex(mode, "field"));
      const [, share] = /^rgb\(255 255 255 \/ (\d+)%\)$/.exec(palette[mode].get("--border-focus")!) ?? [];
      const border = share ? over([255, 255, 255], Number(share) / 100, ground) : rgb(hex(mode, "border-focus"));
      expect(ratio(border, ground), mode).toBeGreaterThanOrEqual(3);
    }
  });

  it("gives a raised surface one edge: a border, or a shadow that draws the line itself", () => {
    for (const mode of ["light", "dark"] as const) {
      for (const shadow of ["floating", "dialog", "toast"]) expect(palette[mode].get(`--${shadow}-shadow`), `${mode}: ${shadow}`).toContain("0 0 0 1px ");
      expect(palette[mode].get("--popover-shadow"), mode).not.toContain("0 0 0 1px ");
    }
    const twice = [...code(app), ...code(kit)].flatMap(({ path, source }) =>
      [...source.matchAll(/["'`]([^"'`\n]*\bshadow-(?:floating|dialog|toast)\b[^"'`\n]*)["'`]/g)].filter(([, list]) => /(?:^|\s)border(?:\s|$)/.test(list!)).map(([, list]) => `${path}: ${list}`),
    );
    expect(twice).toEqual([]);
  });

  it("has a shadow only under what floats: what lies on the page has a line", () => {
    for (const mode of ["light", "dark"] as const) expect(palette[mode].get("--segment-shadow"), mode).toMatch(/^0 0 0 1px \S+$/);
    const blurred = [...code(app).filter(({ path }) => !/(^|\/)dev(-|\/)|gallery/.test(path)), ...code(kit)].flatMap(({ path, source }) => [
      ...[...source.matchAll(/(?<![\w-])shadow-(?:2xs|xs|sm|md|lg|xl|2xl)(?![\w-])/g)].map(([name]) => `${path}: ${name}`),
      // Of its own making: a line around it, or one inside it. The third number is how far it blurs: 3px softens a line, more is a shadow.
      ...[...source.matchAll(/(?<![\w-])shadow-\[([^\]]+)\]/g)].filter(([, layers]) => /(?:^|,)(?:inset_)?-?[\d.]+(?:px)?_-?[\d.]+(?:px)?_(?:[4-9]|\d\d)/.test(layers!)).map(([name]) => `${path}: ${name}`),
    ]);
    expect(blurred).toEqual([]);
  });

  it("says with a line, or in the system's own text color, what a fill or a shadow can't say in high contrast", () => {
    // A picked row of a table is its `data-state`. A hidden radio is in the label that shows it. The router's own
    // `data-status="active"` isn't in the list: it is on Home's link too, whatever page is open.
    const selected = [".bg-selected", ".bg-selected-row", ".outline-primary.outline-solid", "[data-active]", "[data-selected]", '[data-state="selected"]', '[aria-selected="true"]', '[aria-checked="true"]', '[aria-pressed="true"]', "input.sr-only:checked"];
    for (const mark of selected) expect(setOn(mark), mark).toEqual(["outline: 2px solid; outline-offset: -2px;"]);
    expect(setOn("[data-status=")).toEqual([]);
    for (const mark of ['[data-slot="switch"]', ".bg-tint", ".bg-agent-tint:empty", ".bg-accent.animate-pulse:empty", ".shadow-dialog", ".shadow-floating", ".shadow-toast"]) expect(setOn(mark), mark).toEqual(["outline: 1px solid; outline-offset: -1px;"]);
    for (const mark of ['[data-slot="switch-thumb"]', '.bg-border[role="separator"]', ".after\\:bg-border)::after"]) expect(setOn(mark), mark).toEqual(["forced-color-adjust: none; background-color: CanvasText;"]);
    for (const mark of [".bg-meter-track", '[role="progressbar"]', '[style*="background"]']) expect(setOn(mark), mark).toEqual(["forced-color-adjust: none;"]);
    // What isn't marked has a see-through edge, which the browser would draw like the marked one's: a line, a tab, a ring.
    for (const mark of [".border-transparent", '[class*="border-l-"]', '[class*="border-b-"]', ".border-2"]) expect(setOn(mark), mark).toEqual(["border-color: Canvas;"]);
    // A picture to pick has that ring. The picked one keeps it, and needs no second line across its name.
    expect(css).toContain('.border-2:not([aria-checked="true"] *)');
    expect(css).toContain('[aria-checked="true"]:not(:has(.border-2.border-transparent)),');
    for (const mark of ["[data-highlighted]", '[data-slot="slider-thumb"]', "input:is(.sr-only, .opacity-0)"]) expect(setOn(mark), mark).toEqual(["outline: 2px solid Highlight;"]);
    // Focus has the last word: all but a toast's edge weigh nothing (`:where`), and a focused toast weighs as much as that.
    const block = highContrast();
    expect(block.at(-1)!.selector).toMatch(/^:focus-visible, \[data-sonner-toast\]:focus-visible,/);
    for (const { selector } of block.slice(0, -1)) expect(selector).toMatch(/^:where\([^{]+\)(, \[data-sonner-toast\]\.shadow-toast|::after)?$/);
  });

  it("draws every empty mark in high contrast, whatever strong color fills it, but no part of a meter or a picture", () => {
    const [marks] = highContrast().filter(({ selector }) => selector.includes('[data-slot="switch-thumb"]'));
    const [, listed] = /:is\(([^()]*)\):empty/.exec(marks!.selector)!;
    const known = new Set(listed!.split(",").map((name) => name.trim().slice(1)));
    for (const own of [".forced-color-adjust-none", ".bg-meter-track", '[role="progressbar"]']) expect(/:empty:not\((.*)\)/.exec(marks!.selector)![1], own).toContain(own);
    // Every small thing in the code that is nothing but a fill: `<span className="size-2 rounded-full bg-success" />`.
    const empty = /<(?:span|div)\b((?:[^<>{}]|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}|=>)*?)\/>/g;
    const strong = /(?<![\w:/-])bg-(?:primary|primary-foreground|agent|agent-foreground|link|tint-foreground|success|warning|destructive|important|line-number|muted-foreground|foreground|current)(?![\w/-])/g;
    const lost = [...code(app), ...code(kit)].flatMap(({ path, source }) =>
      [...source.matchAll(empty)].filter(([, tag]) => !tag!.includes("forced-color-adjust-none")).flatMap(([, tag]) => [...tag!.matchAll(strong)].filter(([name]) => !known.has(name!)).map(([name]) => `${path}: ${name}`)),
    );
    expect(lost).toEqual([]);
  });

  it("puts a ground under the buttons at a row's end in high contrast, which takes the fade away", () => {
    const fades = [...code(app), ...code(kit)].flatMap(({ path, source }) =>
      [...source.matchAll(/"[^"\n]*bg-\[linear-gradient\(to_right,transparent,[^"\n]*"/g)].map(([classes]) => ({ path, classes })),
    );
    expect(fades.length).toBeGreaterThan(2);
    expect(fades.filter(({ classes }) => !classes.includes("forced-colors:bg-[Canvas]")).map(({ path }) => path)).toEqual([]);
  });

  it("keeps people's designs and small pictures in their own colors in high contrast", () => {
    for (const path of ["design/canvas/artboard-host.tsx", "design/present/artboard-frame.tsx"]) expect(readFileSync(new URL(`features/${path}`, app), "utf8"), path).toContain("forced-color-adjust-none");
  });

  it("keeps a document's bullets, ticks, callouts and what is selected in high contrast", () => {
    const page = stylesheet(new URL("features/files/editor/page/page.css", app));
    const own = "forced-color-adjust: none;";
    for (const mark of [".page-callout::after", ".page-dropcursor"]) expect(setOn(mark, page), mark).toEqual([`${own} background-color: CanvasText;`]);
    expect(setOn("li::before", page)).toEqual([`${own} background-color: CanvasText;`, "background-color: transparent; box-shadow: inset 0 0 0 1px CanvasText;"]);
    expect(setOn('input[type="checkbox"]:checked', page)).toEqual([own]);
    expect(setOn('input[type="checkbox"]:focus-visible', page)).toEqual(["outline: 2px solid Highlight;"]);
    expect(setOn(".selectedCell", page)).toEqual(["outline: 2px solid; outline-offset: -2px;"]);
    for (const mark of [".is-selected", ".ProseMirror-selectednode"]) expect(setOn(mark, page), mark).toEqual(["outline: 2px solid; outline-offset: 1px;"]);
  });
});
