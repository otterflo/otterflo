// One image call on Google's Interactions API (contracts/model-routing.md, "Images"), as Google
// documents it (aistudio.google.com/docs/image-generation, api-reference/interactions-api,
// api-errors, safety-settings; read 2026-12-09): `POST /v1beta/interactions` with the key in
// `x-goog-api-key`, the image asked for in `response_format`, answered at once with the image as
// base64 in a `model_output` step. Otterflo Cloud's gateway takes the same call at its Google
// address, with the call's cloud token as the key. Framework-free.
import { redactSecrets } from '../../memory/lib/never-store.js';
import type { ImageUsage } from './image-cost.js';
import type { AspectRatio, ImageSize, ImageThinking } from './image-models.js';

/** Where the call goes, with which key: the workspace's, the deployment's, or a cloud token. Never logged. */
export interface ImageTarget {
  model: string;
  /** Google's API root (`https://generativelanguage.googleapis.com`) or the gateway's Google address. */
  baseUrl: string;
  apiKey: string | null;
}

/** Google's API root, as the API calls it for a workspace's own key and the included models. */
export const GOOGLE_API_ROOT = 'https://generativelanguage.googleapis.com';

/**
 * The Interactions API's revision the image docs' examples send: it pins the `steps` answer, and
 * Otterflo Cloud's gateway sends the same.
 */
export const API_REVISION = '2026-05-20';

/** A reference image, sent inline (never a URL: the call reads nothing from the internet). */
export interface ReferenceImage {
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  /** Base64. */
  data: string;
}

export interface ImageCall {
  prompt: string;
  references: readonly ReferenceImage[];
  size: ImageSize;
  aspect?: AspectRatio | null;
  thinking?: ImageThinking | null;
}

export interface ImageRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

const root = (url: string) => url.replace(/\/+$/, '');

/**
 * The HTTP request: the references first and the prompt after them (as Google's editing examples
 * send them), a PNG at the size asked, nothing kept on Google's side (`store: false`), and no
 * tools, no earlier interaction and no output limit (image models take none).
 */
export function imageRequest(target: ImageTarget, call: ImageCall): ImageRequest {
  const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json', 'api-revision': API_REVISION };
  if (target.apiKey) headers['x-goog-api-key'] = target.apiKey;
  const input = [
    ...call.references.map((reference) => ({ type: 'image', mime_type: reference.mimeType, data: reference.data })),
    { type: 'text', text: call.prompt },
  ];
  const body = {
    model: target.model,
    input,
    response_format: { type: 'image', mime_type: 'image/png', image_size: call.size, ...(call.aspect ? { aspect_ratio: call.aspect } : {}) },
    ...(call.thinking ? { generation_config: { thinking_level: call.thinking } } : {}),
    store: false,
  };
  return { url: `${root(target.baseUrl)}/v1beta/interactions`, headers, body: JSON.stringify(body) };
}

/** An image the answer holds. */
export interface AnswerImage {
  mimeType: string;
  /** Base64. */
  data: string;
}

/** What an answer said: its images (the last is the one made), its words, and what it used. */
export interface ImageAnswer {
  status: string | null;
  images: AnswerImage[];
  text: string;
  /** Null when the answer doesn't say: the call is charged its worst case. */
  usage: ImageUsage | null;
}

type Data = Record<string, unknown>;
const isObject = (value: unknown): value is Data => !!value && typeof value === 'object' && !Array.isArray(value);
const count = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null);

/** The answer's `usage`, or null when it has none it can be charged by. */
export function usageOf(value: unknown): ImageUsage | null {
  if (!isObject(value)) return null;
  const input = count(value.total_input_tokens);
  const output = count(value.total_output_tokens);
  if (input === null || output === null) return null;
  const byModality = Array.isArray(value.output_tokens_by_modality) ? value.output_tokens_by_modality.filter(isObject) : [];
  const image = byModality.filter((entry) => entry.modality === 'image').reduce((sum, entry) => sum + (count(entry.tokens) ?? 0), 0);
  const thought = count(value.total_thought_tokens) ?? 0;
  return { inputTokens: input, imageTokens: image, textTokens: Math.max(0, output - image) + thought };
}

/** What Otterflo Cloud's gateway charged for a call (`x-otterflo-charged`), in cents. */
export interface ChargeReport {
  kind: 'none' | 'used' | 'worst';
  cents: number;
}

const MICROS_PER_CENT = 10_000;

function chargeReport(kind: unknown, micros: unknown): ChargeReport | null {
  if (kind !== 'none' && kind !== 'used' && kind !== 'worst') return null;
  const amount = typeof micros === 'string' && /^\d+$/.test(micros) ? Number(micros) : micros;
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) return null;
  return { kind, cents: kind === 'none' ? 0 : amount / MICROS_PER_CENT };
}

/** The gateway's charge, from an answer's headers; null from Google, or a gateway before it said. */
export function chargeReportOf(headers: Readonly<Record<string, string>> | undefined): ChargeReport | null {
  return headers ? chargeReport(headers['x-otterflo-charged'], headers['x-otterflo-charged-micros']) : null;
}

/** The header that asks the gateway to keep a call alive past the edge's 100 seconds, and that its answer says back. */
export const KEEPALIVE_HEADER = 'x-otterflo-keepalive';

/** A kept-alive answer's envelope: Google's status, the gateway's charge, and Google's body. */
export interface KeptAliveAnswer {
  status: number;
  charged: ChargeReport | null;
  body: unknown;
}

/** Reads a kept-alive answer: newlines while the call worked, then `{"status","charged","chargedMicros","body"}`. */
export function readKeptAlive(text: string): KeptAliveAnswer {
  const parsed = JSON.parse(text) as unknown;
  if (!isObject(parsed) || typeof parsed.status !== 'number' || !Number.isInteger(parsed.status)) throw new Error("Otterflo Cloud's answer had no status.");
  return { status: parsed.status, charged: chargeReport(parsed.charged, parsed.chargedMicros), body: parsed.body };
}

/** Reads a `200` answer: the images and text of its `model_output` steps, and its usage. */
export function readImageAnswer(body: unknown): ImageAnswer {
  const answer = isObject(body) ? body : {};
  const images: AnswerImage[] = [];
  const words: string[] = [];
  for (const step of Array.isArray(answer.steps) ? answer.steps.filter(isObject) : []) {
    if (step.type !== 'model_output') continue;
    for (const block of Array.isArray(step.content) ? step.content.filter(isObject) : []) {
      if (block.type === 'image' && typeof block.data === 'string' && block.data) {
        images.push({ mimeType: typeof block.mime_type === 'string' ? block.mime_type : 'image/png', data: block.data });
      } else if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
        words.push(block.text.trim());
      }
    }
  }
  return { status: typeof answer.status === 'string' ? answer.status : null, images, text: words.join('\n'), usage: usageOf(answer.usage) };
}

/**
 * Google's codes for a call its policies or safety filters stopped (api-errors, "Generation blocked
 * codes"), answered `400`: the prompt or the references must change, so the call isn't tried on
 * another model.
 */
export const BLOCKED_CODES: ReadonlySet<string> = new Set([
  'safety',
  'recitation',
  'language',
  'prohibited_content',
  'spii',
  'blocklist',
  'image_safety',
  'image_prohibited_content',
  'image_recitation',
  'image_other',
  'content_blocked',
]);

/** Why a call didn't make an image, and whether the next model may be tried. */
export interface ImageRefusal {
  /** `blocked`: a safety or policy block. `busy`: overloaded, rate-limited or unavailable, worth another model. */
  kind: 'blocked' | 'no_image' | 'key' | 'busy' | 'other';
  /** One plain sentence for the agent, never a key. */
  message: string;
  /** Google's (or the gateway's) code, when it sent one. */
  code: string | null;
}

/** The first line of a text, at most `max` characters. */
export function firstLine(text: string, max = 300): string {
  const line = text.split('\n')[0]!.trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** An error answer's code and message, from its text or, in a kept-alive answer's envelope, its JSON. */
function errorOf(body: unknown): { code: string | null; message: string | null } {
  let parsed = body;
  if (typeof body === 'string') {
    try {
      parsed = JSON.parse(body) as unknown;
    } catch {
      return { code: null, message: null };
    }
  }
  const error = isObject(parsed) && isObject(parsed.error) ? parsed.error : null;
  const code = error && typeof error.code === 'string' ? error.code : null;
  const message = error && typeof error.message === 'string' && error.message.trim() ? error.message.trim() : null;
  return { code, message };
}

/** A project's number in a provider's words (`project_number:1234…`, `projects/1234…`, `project 1234…`). */
const PROJECT_NUMBER = /(\bprojects?(?:_number|_id| number)?[\s:='"/#]{0,3})\d{5,}/gi;

/**
 * A provider's words with what names an account taken out, before an agent sees them: key-shaped
 * text (memory/lib/never-store.ts), each key in use, and project numbers.
 */
export function redactProviderText(text: string, keys: ReadonlyArray<string | null | undefined> = []): string {
  return redactSecrets(text, keys).replace(PROJECT_NUMBER, '$1[redacted]');
}

/** The statuses an edge in front of Otterflo Cloud answers when the gateway or its connection fails: Cloudflare's 52x among them. */
export const EDGE_FAILURES: ReadonlySet<number> = new Set([502, 504, 520, 521, 522, 523, 524, 525, 526, 527]);

/**
 * An error answer in plain words, with any key taken out (`keys`: the ones in use). `label` names
 * who answered: "Google" for a workspace's own key and the included models, whose refusal of the key
 * itself is said in fixed words (Google's name the key and the project); "Otterflo Cloud" through
 * the gateway, whose own refusals (its plan, the call's limit) are said as the cloud says them.
 */
export function describeImageRefusal(label: string, model: string, status: number, body: unknown, keys: ReadonlyArray<string | null | undefined> = []): ImageRefusal {
  const { code, message } = errorOf(body);
  const said = message ? redactProviderText(firstLine(message), keys) : null;
  if (code && BLOCKED_CODES.has(code)) {
    return {
      kind: 'blocked',
      code,
      message: `${label} declined to make this image${said ? `: ${said}` : '.'} Change the prompt or the reference images, then try again. Nothing was charged.`,
    };
  }
  if (code === 'no_image') {
    return { kind: 'no_image', code, message: `The model couldn't make an image from this prompt${said ? ` (${said})` : ''}. Describe it another way and try again.` };
  }
  if (status === 401 || status === 402 || status === 403) {
    // Otterflo Cloud's refusals (its plan's allowance, the call's limit, the service off) carry its own words.
    if (label !== 'Google' && said) return { kind: 'key', code, message: said };
    if (status === 402) return { kind: 'key', code, message: `${label} says the prepaid credit of the key this workspace uses is used up, so no image was made.` };
    // Google's own words for a refused key name the key and its project: never passed on.
    return { kind: 'key', code, message: `${label} refused the key this workspace uses for images. An owner or admin can check it in Settings › Models.` };
  }
  if (status === 404) return { kind: 'busy', code, message: said ? `${label} doesn't serve ${model}: ${said}` : `${label} doesn't serve ${model}.` };
  if (status === 429 || status === 500 || status === 503 || EDGE_FAILURES.has(status)) {
    return { kind: 'busy', code, message: said ? `${label} couldn't make the image now (${status}): ${said}` : `${label} is busy (${status}). Try again in a minute.` };
  }
  return { kind: 'other', code, message: said ? `The call to ${label} failed: ${said}` : `The call to ${label} failed (${status}).` };
}
