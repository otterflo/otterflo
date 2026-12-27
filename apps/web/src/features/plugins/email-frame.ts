/*
 * The page a write card shows an email's HTML version in: a sandboxed frame that runs nothing,
 * loads nothing and leads nowhere. The frame's `sandbox` and the page's own policy hold that,
 * whatever the email says (`HtmlVersion`, email-html.tsx).
 */

/** Nothing comes from anywhere: only the email's own styles, and pictures that are inside it. */
const POLICY = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

/** What a mail app starts from: the email's own styles come after it, and its `<body bgcolor>` stays (the white is the frame's). */
const STYLES = "html{color:#1f1f1f;font:14px/1.45 system-ui,sans-serif;overflow-wrap:break-word}body{margin:12px}img{max-width:100%}a{color:#0b57d0;text-decoration:underline}";

export function framePage(html: string): string {
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}"><style>${STYLES}</style>${settled(html)}`;
}

/**
 * What mail apps leave out too, and what could still reach a server with nothing to see (a
 * `<link>`) or give a link its address back (SVG's animations).
 */
const LEFT_OUT = "script, iframe, frame, object, embed, applet, link, meta, base, svg animate, svg set";
/** What a click could follow: links, and in Safari any part of a formula with an address. */
const LINKS = "a, area, math, math *";
/** How often an email is read at most, to see it stay the same. */
const READINGS = 10;

/**
 * The email with nothing to follow: a click on a link would open its page inside the card, so its
 * address is only its tip. Read until it stays the same, since broken HTML can hide a link from one
 * reading and have it in the next, the frame's own. One that never does shows as its code.
 */
function settled(html: string): string {
  if (typeof DOMParser === "undefined") return html;
  let email = html;
  for (let reading = 0; reading < READINGS; reading++) {
    // As the frame reads it: without the doctype a table sits elsewhere.
    const page = new DOMParser().parseFromString(`<!doctype html>${email}`, "text/html");
    // A browser draws the ones that say they are a shadow root, whose links no search here finds.
    for (const part of page.querySelectorAll("template")) part.outerHTML = part.innerHTML;
    for (const part of page.querySelectorAll(LEFT_OUT)) part.remove();
    for (const link of page.querySelectorAll(LINKS)) {
      const address = link.getAttribute("href") ?? link.getAttribute("xlink:href");
      for (const name of ["href", "xlink:href", "target", "ping"]) link.removeAttribute(name);
      if (address) link.setAttribute("title", address);
    }
    const next = page.documentElement.outerHTML;
    if (next === email) return email;
    email = next;
  }
  return `<pre>${html.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</pre>`;
}

/** An address of a picture outside the email: one on a server, or a file sent with it (`cid:`). */
const OUTSIDE = /(?:\b(?:src|srcset|background)\s*=|url\()\s*(?:["']\s*)?(?!data:|#|["'\s>)])/i;

/** The email has pictures this page won't load. */
export const hasPictures = (html: string): boolean => OUTSIDE.test(html);

/**
 * What this page leaves out, or the email or a browser hides, though it goes out and some mail apps
 * show it: a page in the page, the words in place of a film, words that say they are hidden or are
 * for Outlook alone.
 */
const HIDDEN = /<!--\[if\b|<(?:iframe|frame|object|embed|applet|video|audio|dialog|noembed|noframes)\b|<[a-z][^<>]*\s(?:hidden|popover)(?=[\s=>/])|\bdisplay\s*:\s*none|\bvisibility\s*:\s*hidden/i;

/**
 * The same for words that are drawn and can't be seen: see-through, too small to read, off the page
 * or cut away. These are the usual ways, not all there are: the code stays a click away.
 */
const UNSEEN = [
  /(?<![\w-])(?:opacity|font(?:-size)?)\s*:\s*(?:0|0?\.0\d*)(?![\d.])/i,
  /(?<![\w-])color\s*:\s*transparent/i,
  /(?<![\w-])font(?:-size)?\s*:\s*[1-3](?:\.\d+)?p[tx]/i,
  /(?<![\w-])(?:text-indent|left|right|top|bottom|margin(?:-[a-z]+)?)\s*:\s*-\d{3}/i,
  /(?<![\w-])(?:clip(?:-path)?\s*:|transform\s*:\s*scale\(\s*0(?![\d.]))/i,
];
/** No room hides words only where what sticks out is cut off. */
const NO_ROOM = /(?<![\w-])(?:max-)?(?:height|width)\s*:\s*0(?![\d.])/i;
const CUT_OFF = /(?<![\w-])overflow(?:-[xy])?\s*:\s*(?:hidden|clip)/i;
/** Words as white as the page, or nearly, and a color that could be behind them: with none in the whole email nobody sees them. */
const WHITE = String.raw`(?:white|#f{3}|#(?:f[\da-f]){3}|rgba?\(\s*2[45]\d\s*,\s*2[45]\d\s*,\s*2[45]\d)\b`;
const WHITE_WORDS = new RegExp(String.raw`(?<![\w-])color\s*[:=]\s*(?:["']\s*)?${WHITE}`, "i");
const COLOR_BEHIND = new RegExp(String.raw`\b(?:background(?:-color|-image)?|bgcolor)\s*[:=]\s*(?:["']\s*)?(?!\s|["']|${WHITE}|(?:transparent|none|inherit|initial|unset)\b)`, "i");

/** The email's tags and styles without its words: "Color: White" in an order hides nothing. */
function markup(html: string): string {
  const [, ...parts] = html.split("<");
  return parts.map((part) => `<${/^(?:style\b|!--)/i.test(part) || !part.includes(">") ? part : part.slice(0, part.lastIndexOf(">") + 1)}`).join("");
}

/** The email may have parts nobody sees on this page. */
export function hidesParts(html: string): boolean {
  const code = markup(html);
  const has = (style: RegExp) => style.test(code);
  return has(HIDDEN) || UNSEEN.some(has) || (has(NO_ROOM) && has(CUT_OFF)) || (has(WHITE_WORDS) && !has(COLOR_BEHIND));
}
