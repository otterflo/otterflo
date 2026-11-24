// What people may put in the user fields Better Auth lets them set (signing up, Settings ·
// Account): a name, an email address and a picture. Framework-free, so Better Auth's config and
// the tests can use it.

/** A name: what members, the invite page and every "<agent> for <person>" show. */
export const MAX_NAME_LENGTH = 100;
/** An address as SMTP allows it (RFC 5321). */
export const MAX_EMAIL_LENGTH = 254;
/** A picture's URL. */
export const MAX_IMAGE_URL_LENGTH = 2048;

/** The fields a browser may send to each route that sets user fields. Anything else answers 400. */
export const USER_FIELD_ROUTES: Readonly<Record<string, readonly string[]>> = {
  '/sign-up/email': ['name', 'email', 'password', 'image', 'callbackURL', 'rememberMe'],
  '/update-user': ['name', 'image'],
  // Signing up or in with an email code (contracts/onboarding.md, "Sign up").
  '/sign-in/email-otp': ['email', 'otp', 'name'],
};

/** A value someone sent that a field can't take, with what to tell them. */
export class UserFieldError extends Error {}

/** A name as entered, trimmed: 1 to 100 characters. */
export function checkName(value: unknown): string {
  if (typeof value !== 'string') throw new UserFieldError('name must be text.');
  const name = value.trim();
  if (!name) throw new UserFieldError("name can't be empty.");
  if ([...name].length > MAX_NAME_LENGTH) throw new UserFieldError(`name can be at most ${MAX_NAME_LENGTH} characters.`);
  return name;
}

/** An email address of at most 254 characters (Better Auth checks the rest of its form). */
export function checkEmail(value: unknown): string {
  if (typeof value !== 'string') throw new UserFieldError('email must be text.');
  if (value.trim().length > MAX_EMAIL_LENGTH) throw new UserFieldError(`email can be at most ${MAX_EMAIL_LENGTH} characters.`);
  return value;
}

/** A picture: null to have none, or an http(s) URL of at most 2048 characters. */
export function checkImage(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') throw new UserFieldError('image must be a URL, or null for none.');
  if (value.length > MAX_IMAGE_URL_LENGTH) throw new UserFieldError(`image can be at most ${MAX_IMAGE_URL_LENGTH} characters.`);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new UserFieldError('image must be an http or https URL, or null for none.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new UserFieldError('image must be an http or https URL, or null for none.');
  return value;
}

/**
 * The body of a request to a route that sets user fields, checked: only the fields that route
 * takes, a trimmed name, and an email and picture that fit. Throws UserFieldError otherwise.
 */
export function checkUserFields(route: string, body: unknown): Record<string, unknown> {
  const allowed = USER_FIELD_ROUTES[route];
  if (!allowed) return (body ?? {}) as Record<string, unknown>;
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new UserFieldError('Send the fields as a JSON object.');
  const fields = body as Record<string, unknown>;
  const unknown = Object.keys(fields).find((key) => !allowed.includes(key));
  if (unknown) throw new UserFieldError(`${unknown} can't be set here. This takes ${allowed.join(', ')}.`);
  const checked = { ...fields };
  if ('name' in fields) checked.name = checkName(fields.name);
  if ('email' in fields) checkEmail(fields.email);
  if ('image' in fields) checkImage(fields.image);
  return checked;
}

/**
 * A name and picture from elsewhere (a Google profile), made to fit rather than refused: the
 * name trimmed and cut to 100 characters, a picture that isn't an http(s) URL of at most 2048
 * characters dropped.
 */
export function fitProfile(fields: { name?: unknown; image?: unknown }): { name?: string; image?: string | null } {
  const fitted: { name?: string; image?: string | null } = {};
  if (typeof fields.name === 'string') fitted.name = [...fields.name.trim()].slice(0, MAX_NAME_LENGTH).join('');
  if ('image' in fields && fields.image !== undefined) {
    try {
      fitted.image = checkImage(fields.image);
    } catch {
      fitted.image = null;
    }
  }
  return fitted;
}
