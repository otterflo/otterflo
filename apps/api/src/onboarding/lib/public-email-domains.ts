// Personal email domains: an address on one says nothing about the company (contracts/onboarding.md,
// "Company lookup"), and domain join is never offered for one. Framework-free.

/** Mail providers anyone can sign up with. Lower case. */
export const PUBLIC_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'passport.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'proton.me',
  'protonmail.com',
  'protonmail.ch',
  'pm.me',
  'yahoo.com',
  'ymail.com',
  'rocketmail.com',
  'aol.com',
  'aim.com',
  'gmx.com',
  'gmx.net',
  'gmx.de',
  'web.de',
  'mail.com',
  'email.com',
  'zoho.com',
  'zohomail.com',
  'yandex.com',
  'yandex.ru',
  'mail.ru',
  'inbox.ru',
  'list.ru',
  'bk.ru',
  'rambler.ru',
  'fastmail.com',
  'fastmail.fm',
  'hey.com',
  'tutanota.com',
  'tutanota.de',
  'tuta.io',
  'tuta.com',
  'qq.com',
  '163.com',
  '126.com',
  'yeah.net',
  'sina.com',
  'naver.com',
  'daum.net',
  'hanmail.net',
  'orange.fr',
  'wanadoo.fr',
  'free.fr',
  'laposte.net',
  'sfr.fr',
  'libero.it',
  'virgilio.it',
  't-online.de',
  'btinternet.com',
  'sky.com',
  'virginmedia.com',
  'comcast.net',
  'verizon.net',
  'att.net',
  'sbcglobal.net',
  'bellsouth.net',
  'cox.net',
  'charter.net',
  'earthlink.net',
  'optonline.net',
  'shaw.ca',
  'rogers.com',
  'sympatico.ca',
  'bigpond.com',
  'optusnet.com.au',
  'xtra.co.nz',
  'rediffmail.com',
  'duck.com',
  'skiff.com',
  'mailbox.org',
  'posteo.de',
  'posteo.net',
  'hushmail.com',
  'runbox.com',
  'seznam.cz',
  'wp.pl',
  'o2.pl',
  'interia.pl',
  'onet.pl',
  'uol.com.br',
  'bol.com.br',
  'terra.com.br',
]);

/** Country versions of the big providers: yahoo.co.uk, hotmail.fr, outlook.de, live.co.uk… */
const PROVIDER_FAMILIES = /^(yahoo|ymail|hotmail|outlook|live|msn|gmx|yandex|aol|googlemail)\.[a-z]{2,3}(\.[a-z]{2})?$/;

/** Whether an email domain belongs to a mail provider anyone can sign up with. */
export function isPublicEmailDomain(domain: string): boolean {
  const lower = domain.trim().toLowerCase().replace(/\.$/, '');
  return PUBLIC_EMAIL_DOMAINS.has(lower) || PROVIDER_FAMILIES.test(lower);
}

/** The domain of an email address, lower case, or null when it has none. */
export function emailDomain(email: string): string | null {
  const at = email.lastIndexOf('@');
  if (at < 1 || at === email.length - 1) return null;
  const domain = email.slice(at + 1).trim().toLowerCase().replace(/\.$/, '');
  return /^[a-z0-9.-]+$/.test(domain) && domain.includes('.') ? domain : null;
}
