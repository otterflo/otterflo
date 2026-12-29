// The page every email is drawn on (contracts/product-api.md, "How emails look"): the logo, then the
// text, on white in every mail app. Framework-free.
import { oneLine } from '../../common/lib/quoted-text.js';

/** The logo's picture, which the web app serves. apps/web/scripts/email-logo.mjs draws it. */
export const EMAIL_LOGO_PATH = '/brand/otterflo-email.png';
/** The logo's blue: links, and the name in place of a logo a mail app keeps back. */
export const EMAIL_LINK_COLOR = '#16306F';

export const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Marks that turn the text after them around. */
const TURNS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
/** A character that shows: not a space, and not one that draws nothing, such as a zero-width space. */
const SEEN = /[^\s\p{Default_Ignorable_Code_Point}\u2800]/u;

/** A name someone chose, on one line: it can't add lines of its own to an email, or turn its text around. `fallback` when that leaves nothing to see. */
export function nameLine(name: string, fallback = ''): string {
  const line = oneLine(name).replace(TURNS, '').replace(/\s+/g, ' ').trim();
  return SEEN.test(line) ? line : fallback;
}

/**
 * An email's HTML around `body`, its blocks. Without `webUrl` there is no logo. The logo is a picture
 * on white with "Otterflo" as its text, since many mail apps keep pictures back until asked. The
 * ground and the text both have a color, so a mail app's dark mode turns both around or neither.
 * Long words break: the table would grow to the longest one, wider than a phone.
 */
export function emailHtml(webUrl: string | undefined, body: string[]): string {
  const logo = `<p style="margin: 0 0 24px"><img src="${escapeHtml(`${webUrl}${EMAIL_LOGO_PATH}`)}" width="167" height="36" alt="Otterflo" style="display: block; border: 0; font-size: 22px; font-weight: 600; line-height: 36px; color: ${EMAIL_LINK_COLOR}"></p>`;
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light">',
    '<meta name="supported-color-schemes" content="light">',
    '</head>',
    '<body style="margin: 0; background-color: #ffffff">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff">',
    '<tr><td style="padding: 24px; font-family: Inter, system-ui, -apple-system, Arial, sans-serif; font-size: 15px; line-height: 1.5; word-break: break-word; background-color: #ffffff; color: #1d1d1f">',
    ...(webUrl ? [logo] : []),
    ...body,
    '</td></tr>',
    '</table>',
    '</body>',
    '</html>',
  ].join('\n');
}
