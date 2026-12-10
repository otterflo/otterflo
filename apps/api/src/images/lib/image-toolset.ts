// What generate_image does for one caller (contracts/model-routing.md, "Images"): check the call,
// pick the image model the workspace can use, read the reference images as the caller, hold the
// call's worst case from the budgets, call the model (the next one when the first is overloaded),
// save the image as a new version, add it to a design, and answer with its path, size, model and
// cost, and the image itself. Framework-free: the service (services/image-tools.service.ts) gives
// it the models, the files, the budgets and the design.
import type { CallToolResult } from '@modelcontextprotocol/server';
import { normalizePath, pathSegments, splitPath, ToolError } from '../../mcp/lib/paths.js';
import type { ActionDone } from '../../runs/lib/action-notices.js';
import { generatedImageNotice } from '../../runs/lib/action-notices.js';
import type { Effort } from '../../runs/lib/effort.js';
import { ModelHttpError, postStream, type StreamedResponse } from '../../search-answers/lib/model-http.js';
import type { ToolRuleValue } from '../../tool-rules/entities/tool-rule.entity.js';
import { imageCharge, type ImageLimits, type ImageUsage, imageWorstCase } from './image-cost.js';
import { extensionOf, freeName, generatedImageName, imageKind, type ImageKind, MEDIA_TYPES, pngSize } from './image-files.js';
import { type AspectRatio, type ImageRates, type ImageSize, sizeForEffort, thinkingForEffort } from './image-models.js';
import {
  type ChargeReport,
  chargeReportOf,
  describeImageRefusal,
  EDGE_FAILURES,
  firstLine,
  type ImageRefusal,
  imageRequest,
  KEEPALIVE_HEADER,
  readImageAnswer,
  readKeptAlive,
  redactProviderText,
  type ReferenceImage,
} from './interactions.js';

/** generate_image's arguments, as the MCP tool takes them. */
export interface GenerateImageInput {
  prompt: string;
  size?: ImageSize;
  aspect?: AspectRatio;
  references?: string[];
  saveTo?: string;
  designId?: string;
}

/** The longest prompt, in characters. */
export const MAX_PROMPT_CHARS = 20_000;
/** At most this many reference images a call. */
export const MAX_REFERENCES = 4;
/** One reference's most bytes: read_file's limit for an image. */
export const MAX_REFERENCE_BYTES = 5 * 1024 * 1024;
/** All of them together: Google takes 20 MB a request, inline images in base64 and text included. */
export const MAX_REFERENCES_BYTES = 14 * 1024 * 1024;
/** The image the agent sees in the answer, as read_file shows one: at most 5 MiB and 8,000 pixels a side. */
export const SHOWN_IMAGE_BYTES = 5 * 1024 * 1024;
export const SHOWN_IMAGE_SIDE = 8000;
/** A call may take this long: Google says 4K at high thinking can take minutes. */
export const IMAGE_TIMEOUT_MS = 300_000;
/** The most an answer may be: a 4K PNG in base64, with room. */
export const MAX_ANSWER_BYTES = 64 * 1024 * 1024;
/** A kept-alive answer's newlines and envelope around its body. */
const ENVELOPE_BYTES = 1024 * 1024;

/** One image model a call may go to, with the prices it is counted at (the cloud's, through the cloud). */
export interface ImageCandidate {
  model: { provider: string; id: string; name: string };
  rates: ImageRates;
  limits: ImageLimits;
}

/** Where a caller's image calls go: the workspace's Google key, the deployment's included models, or Otterflo Cloud. */
export interface ImageRoute {
  /** Who answers, in messages: "Google", or "Otterflo Cloud". */
  label: string;
  /** Best first; never empty. */
  candidates: ImageCandidate[];
  included: boolean;
  throughCloud: boolean;
  /** ALLOW_PRIVATE_MODEL_ENDPOINTS: false checks the host of each call as it connects. */
  allowPrivate: boolean;
  /** The call's address and key: at hand, or a cloud token minted for this call, revoked by `release`. */
  open(call: { id: string; models: string[]; worstCents: number }): Promise<{ baseUrl: string; apiKey: string | null; release(): Promise<void> }>;
}

/** A place generate_image saves to, as the caller writes there. */
export interface ImageWriter {
  nodeAt(path: string): Promise<{ id: string; kind: 'file' | 'folder'; version?: number | null } | null>;
  writeFile(input: { path: string; content: Uint8Array; mediaType: string }): Promise<{ path: string; version: number; size: number | null; created: boolean; url?: string }>;
  /** Throws what a write at `path` would refuse, before anything is spent (WorkspaceFiles.checkWrite). */
  checkWrite?(path: string): Promise<void>;
}

/** The caller's files: references read with its access, and where images go. */
export interface ImagePlaces {
  read(path: string, maxBytes: number): Promise<{ path: string; bytes: Uint8Array }>;
  /** Writes where the agent names (`saveTo`). */
  named: ImageWriter;
  /**
   * The run's own place for an image the agent doesn't place: a task run's folder, a chat run's
   * own files. Null for a caller outside a run: it names a place.
   */
  own: (() => Promise<{ folder: string; writer: ImageWriter; chatFiles: boolean }>) | null;
  /**
   * Why saving in the run's own place would ask first (a run that read its person's own account,
   * whose own place others read: sharing/lib/shared-writes.ts), or null. An image `saveTo` couldn't
   * take is never kept there then: nobody was asked.
   */
  ownAsks?: () => Promise<string | null>;
}

/** The money: the call's worst case held from every budget that charges it, then settled once. */
export interface ImageSpend {
  hold(call: { id: string; model: { provider: string; id: string }; size: ImageSize; worstCents: number; included: boolean }): Promise<ImageHold>;
}

export interface ImageHold {
  /** `model`: the model the charge is for (the one that answered), when it isn't the one held for. */
  settle(outcome: { status: 'finished' | 'failed' | 'canceled'; chargeCents: number; costCents: number | null; usage: ImageUsage | null; model: { provider: string; id: string } | null }): Promise<void>;
}

/** A design to add the image to, through design_add_asset's own work and rule. */
export interface ImageDesign {
  /** The design's path, from its path or its id; throws when there is none. */
  pathOf(designId: string): Promise<string>;
  /**
   * design_add_asset's rule for adding to the design at `path` now, through the caller's per-call
   * checks as its gate makes them (`call`: this call's arguments, for a card its person answered):
   * only Allowed adds it here. `refusal`: a check's own words.
   */
  rule(path: string, call: GenerateImageInput): Promise<{ rule: ToolRuleValue; refusal?: string }>;
  addAsset(input: { path: string; name: string; from: string }): Promise<{ src: string; name: string }>;
}

type Post = typeof postStream;

export interface ImageToolsetOptions {
  route(): Promise<ImageRoute>;
  effort(): Promise<Effort>;
  places: ImagePlaces;
  spend: ImageSpend;
  design: ImageDesign | null;
  /** Refuses a caller past its rate. */
  limitRate(): Promise<void>;
  /** A run's "Done · Undo" line; none outside a run. */
  notice?: (notice: ActionDone) => void;
  /** The image comes back as an image only to a model that sees images. */
  seesImages: boolean;
  /** The agent hung up: the call stops. */
  signal?: AbortSignal;
  newId(): string;
  now?(): Date;
  /** The provider's HTTP (a fake in tests). */
  post?: Post;
  onProblem?(message: string): void;
}

export interface ImageToolset {
  generate(input: GenerateImageInput): Promise<CallToolResult>;
}

/** One try on one model: an image, a refusal, or a failure, and what it is charged. */
type Attempt =
  | { kind: 'image'; bytes: Buffer; imageKind: ImageKind; usage: ImageUsage | null; chargeCents: number; costCents: number | null }
  | { kind: 'refused'; refusal: ImageRefusal; chargeCents: number; costCents: number | null }
  | { kind: 'failed'; message: string; chargeCents: number; costCents: number | null; usage: ImageUsage | null; canceled?: boolean };

/** A charge as Otterflo Cloud's gateway reported it. */
const reported = (report: ChargeReport) => ({ chargeCents: report.cents, costCents: report.kind === 'used' ? report.cents : null });

const json = (value: unknown) => ({ type: 'text' as const, text: JSON.stringify(value, null, 2) });
const cents = (value: number) => Math.round(value * 100) / 100;

/** Reads a whole answer, refusing one past `max` bytes. */
async function readAll(response: StreamedResponse, max: number): Promise<string> {
  let text = '';
  for await (const chunk of response.chunks) {
    text += chunk;
    if (text.length > max) throw new Error(`The answer was larger than ${Math.round(max / 1024 / 1024)} MiB.`);
  }
  return text;
}

export function createImageToolset(options: ImageToolsetOptions): ImageToolset {
  const post = options.post ?? postStream;
  const now = () => options.now?.() ?? new Date();

  /** One call to one model: its answer read, what it made, and what it is charged. */
  async function attempt(id: string, route: ImageRoute, candidate: ImageCandidate, target: { baseUrl: string; apiKey: string | null }, call: Parameters<typeof imageRequest>[1], worstCents: number): Promise<Attempt> {
    const request = imageRequest({ model: candidate.model.id, baseUrl: target.baseUrl, apiKey: target.apiKey }, call);
    // Through the cloud, the gateway keeps the call alive past the edge's 100 seconds and says what it charged.
    const headers = route.throughCloud ? { ...request.headers, [KEEPALIVE_HEADER]: '1' } : request.headers;
    // Any key in a provider's words, the one in use first, never reaches the agent.
    const clean = (text: string) => redactProviderText(text, [target.apiKey]);
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, IMAGE_TIMEOUT_MS);
    const hangUp = () => controller.abort();
    // The agent may have hung up already: then nothing is sent.
    if (options.signal?.aborted) {
      clearTimeout(timer);
      return { kind: 'failed', message: 'The call stopped: the agent hung up.', chargeCents: 0, costCents: null, usage: null, canceled: true };
    }
    options.signal?.addEventListener('abort', hangUp, { once: true });
    // What the gateway said it charged, once its answer said it.
    let report: ChargeReport | null = null;
    try {
      const response = await post(request.url, headers, request.body, { signal: controller.signal, allowPrivate: route.allowPrivate, headersTimeoutMs: IMAGE_TIMEOUT_MS });
      let status = response.status;
      let body: unknown;
      report = route.throughCloud ? chargeReportOf(response.headers) : null;
      if (route.throughCloud && status === 200 && response.headers?.[KEEPALIVE_HEADER] === '1') {
        // Newlines while Google worked, then the envelope: Google's status and body, and the gateway's charge.
        const kept = readKeptAlive(await readAll(response, MAX_ANSWER_BYTES + ENVELOPE_BYTES));
        status = kept.status;
        report = kept.charged;
        body = kept.body;
      } else {
        body = status < 200 || status >= 300 ? await response.text() : (JSON.parse(await readAll(response, MAX_ANSWER_BYTES)) as unknown);
      }
      if (status < 200 || status >= 300) {
        // Refused: nothing, unless the gateway charged it; through the cloud with no word of it, an edge's failure (502,
        // 52x) may have cut a call Google finishes, so it counts at its worst case, as the gateway counts it.
        const charge = report ? reported(report) : route.throughCloud && EDGE_FAILURES.has(status) ? { chargeCents: worstCents, costCents: null } : { chargeCents: 0, costCents: null };
        return { kind: 'refused', refusal: describeImageRefusal(route.label, candidate.model.id, status, body, [target.apiKey]), ...charge };
      }
      const answer = readImageAnswer(body);
      const charged = report ? reported(report) : imageCharge(candidate.rates, { sent: true, refused: false, usage: answer.usage, worstCents });
      // Without its usage a call costs its worst case, many times an image's price: said in the log, so a field Google
      // renames shows up before every bill does. Never the prompt.
      if (!answer.usage && (!report || report.kind === 'worst')) {
        options.onProblem?.(`Image ${id}: ${candidate.model.id}'s answer had no usage, so it is charged its worst case ($${(charged.chargeCents / 100).toFixed(2)}).`);
      }
      const image = answer.images.at(-1);
      if (!image) {
        const said = answer.text ? `: "${clean(firstLine(answer.text, 200))}"` : '.';
        return { kind: 'failed', message: `The model answered without an image${said} Describe the image another way and try again.`, ...charged, usage: answer.usage };
      }
      const bytes = Buffer.from(image.data, 'base64');
      const kind = imageKind(bytes);
      if (!kind) return { kind: 'failed', message: "The model's answer held no image Otterflo can read. Try again.", ...charged, usage: answer.usage };
      return { kind: 'image', bytes, imageKind: kind, usage: answer.usage, ...charged };
    } catch (error) {
      // Never connected: Google never saw it, so it costs nothing.
      if (error instanceof ModelHttpError && !error.sent) {
        const message = error.code === 'private_address' ? error.message : `${route.label} can't be reached right now. Try again in a few minutes.`;
        return { kind: 'failed', message, chargeCents: 0, costCents: null, usage: null };
      }
      // It went out: Google finishes a call that isn't streamed, so it counts at its worst case, unless the gateway said
      // what it charged before its answer couldn't be read.
      const canceled = !!options.signal?.aborted && !timedOut;
      const message = canceled
        ? 'The call stopped: the agent hung up.'
        : timedOut
          ? 'The image took too long to make. Try a smaller size, or try again.'
          : `${route.label}'s answer couldn't be read${error instanceof Error && error.message ? ` (${clean(firstLine(error.message, 120))})` : ''}. Try again.`;
      const charge = report ? reported(report) : { chargeCents: worstCents, costCents: null };
      return { kind: 'failed', message, ...charge, usage: null, canceled };
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', hangUp);
      controller.abort();
    }
  }

  /** The references, read as the caller, each a PNG, JPEG or WebP image. */
  async function readReferences(paths: readonly string[]): Promise<ReferenceImage[]> {
    const references: ReferenceImage[] = [];
    let total = 0;
    for (const path of paths) {
      const read = await options.places.read(path, MAX_REFERENCE_BYTES);
      const kind = imageKind(read.bytes);
      if (!kind) throw new ToolError(`${read.path} isn't a PNG, JPEG or WebP image, so it can't be a reference.`);
      total += read.bytes.length;
      if (total > MAX_REFERENCES_BYTES) throw new ToolError(`The reference images are larger than ${MAX_REFERENCES_BYTES / 1024 / 1024} MiB together. Use fewer or smaller ones.`);
      references.push({ mimeType: MEDIA_TYPES[kind], data: Buffer.from(read.bytes).toString('base64') });
    }
    return references;
  }

  /** `path`, or "name 2.jpg"… when a file is there: for a path the call's rules weren't checked for. */
  async function freePath(writer: ImageWriter, path: string): Promise<string> {
    const { parent, name } = splitPath(path);
    const taken: string[] = [];
    let candidate = name;
    while (await writer.nodeAt(`${parent === '/' ? '' : parent}/${candidate}`)) {
      taken.push(candidate);
      if (taken.length > 50) throw new ToolError(`${parent} has too many files named like ${name}.`);
      candidate = freeName(name, taken);
    }
    return `${parent === '/' ? '' : parent}/${candidate}`;
  }

  /**
   * Saves the image: at `saveTo`, else under a new name in the run's own place; at the run's place
   * when `saveTo` is refused, unless saving there would ask first (ImagePlaces.ownAsks).
   */
  async function save(bytes: Buffer, kind: ImageKind, saveTo: string | null, at: Date) {
    const mediaType = MEDIA_TYPES[kind];
    const ownPlace = async () => {
      const own = await options.places.own!();
      let name = generatedImageName(at, kind);
      const taken: string[] = [];
      // A name the folder already has gets " 2", " 3"…: an image the agent didn't place never replaces a file.
      while (await own.writer.nodeAt(`${own.folder}/${name}`)) {
        taken.push(name);
        if (taken.length > 50) throw new ToolError(`${own.folder} has too many images named like this one.`);
        name = freeName(generatedImageName(at, kind), taken);
      }
      return { path: `${own.folder}/${name}`, writer: own.writer, chatFiles: own.chatFiles };
    };
    const write = async (target: { path: string; writer: ImageWriter; chatFiles: boolean }) => {
      const before = await target.writer.nodeAt(target.path);
      if (before?.kind === 'folder') throw new ToolError(`${target.path} is a folder. Give saveTo a file's path, ending in .png.`);
      const saved = await target.writer.writeFile({ path: target.path, content: bytes, mediaType });
      const node = await target.writer.nodeAt(saved.path);
      return { ...saved, nodeId: node?.id ?? null, before: before?.version ?? null, chatFiles: target.chatFiles };
    };
    if (!saveTo) return { ...(await write(await ownPlace())), note: null as string | null };
    // The model made a JPEG or WebP though a PNG was asked: saved under its own extension beside the path given, never over
    // a file there (the call's rules were checked for saveTo, not for it).
    const path = kind === 'png' ? saveTo : await freePath(options.places.named, saveTo.replace(/\.png$/i, `.${extensionOf(kind)}`));
    try {
      return { ...(await write({ path, writer: options.places.named, chatFiles: false })), note: path === saveTo ? null : `The model made a ${kind.toUpperCase()}, so it was saved as ${splitPath(path).name}.` };
    } catch (error) {
      // The image is made and paid for: kept at the run's own place rather than lost, when there is one, and only when saving
      // there wouldn't have asked first: nobody was asked about it.
      if (!(error instanceof ToolError) || !options.places.own) throw error;
      const asks = (await options.places.ownAsks?.()) ?? null;
      if (asks) throw new ToolError(`It couldn't be saved at ${path} (${error.message}), and it wasn't kept in the run's own place either, since that asks first: ${asks}`);
      const saved = await write(await ownPlace());
      return { ...saved, note: `It couldn't be saved at ${path} (${error.message}), so it was saved at ${saved.path} instead.` };
    }
  }

  return {
    async generate(input) {
      const prompt = input.prompt.trim();
      if (!prompt) throw new ToolError('Describe the image to make in prompt.');
      if (prompt.length > MAX_PROMPT_CHARS) throw new ToolError(`The prompt is longer than ${MAX_PROMPT_CHARS.toLocaleString('en-US')} characters. Say it in fewer words.`);
      const referencePaths = [...new Set((input.references ?? []).map((path) => normalizePath(path)))];
      if (referencePaths.length > MAX_REFERENCES) throw new ToolError(`Give at most ${MAX_REFERENCES} reference images.`);
      const saveTo = input.saveTo?.trim() ? normalizePath(input.saveTo) : null;
      if (saveTo && !/\.png$/i.test(saveTo)) throw new ToolError('saveTo is a file path ending in .png, such as /Marketing/Spring launch/hero.png.');
      if (saveTo && pathSegments(saveTo).length < 2) throw new ToolError('Save the image inside a team folder, for example /Marketing/hero.png.');
      if (!saveTo && !options.places.own) {
        throw new ToolError('Say where to save the image with saveTo: a path ending in .png in a folder you can write, such as /Marketing/hero.png.');
      }
      const designId = input.designId?.trim() || null;
      if (designId && !options.design) throw new ToolError("Designs can't be changed from here, so leave out designId.");

      await options.limitRate();
      const route = await options.route();
      const effort = await options.effort();
      const size = input.size ?? sizeForEffort(effort);
      const references = await readReferences(referencePaths);
      // Found before anything is spent: a design that isn't there, or a place the caller can't write, costs nothing.
      const designPath = designId ? await options.design!.pathOf(designId) : null;
      if (saveTo) await options.places.named.checkWrite?.(saveTo);

      const call = { prompt, references, size, aspect: input.aspect ?? null, thinking: thinkingForEffort(effort, route.throughCloud) };
      const promptBytes = Buffer.byteLength(prompt, 'utf8');
      const worsts = route.candidates.map((candidate) => imageWorstCase(candidate.rates, candidate.limits, { promptBytes, references: references.length, size }).cents);
      // Held once for the call: enough for whichever model ends up answering. Every candidate is priced.
      const worstCents = Math.max(...worsts);
      if (!Number.isFinite(worstCents) || worstCents <= 0) throw new ToolError("The image model has no price here, so no image can be made inside the budgets.");
      const at = now();
      const id = options.newId();
      const hold = await options.spend.hold({ id, model: route.candidates[0]!.model, size, worstCents, included: route.included });

      let chargeCents = 0;
      let costCents: number | null = 0;
      let usage: ImageUsage | null = null;
      // The model the charge is for: the last one that was sent the call and charged for it.
      let charged: ImageCandidate['model'] | null = null;
      let made: { bytes: Buffer; kind: ImageKind; candidate: ImageCandidate } | null = null;
      let failure: string | null = null;
      let canceled = false;
      let settled = false;
      const settle = async (status: 'finished' | 'failed' | 'canceled') => {
        if (settled) return;
        settled = true;
        await hold
          .settle({ status, chargeCents, costCents: costCents === null ? null : costCents, usage, model: charged })
          .catch((error: unknown) => options.onProblem?.(`Image ${id} wasn't settled: ${error instanceof Error ? error.message : String(error)}`));
      };
      try {
        const target = await route.open({ id, models: route.candidates.map((candidate) => candidate.model.id), worstCents });
        try {
          for (const [index, candidate] of route.candidates.entries()) {
            const tried = await attempt(id, route, candidate, target, call, worsts[index]!);
            chargeCents += tried.chargeCents;
            if (tried.chargeCents > 0) charged = candidate.model;
            if (tried.kind === 'image') {
              costCents = costCents === null || tried.costCents === null ? null : costCents + tried.costCents;
              usage = tried.usage;
              made = { bytes: tried.bytes, kind: tried.imageKind, candidate };
              charged = candidate.model;
              break;
            }
            if (tried.kind === 'refused') {
              // Overloaded or not served, and charged nothing: the next model, once, under the same hold. One charged (an
              // edge cut a call Google may finish) isn't tried again on another.
              if (tried.refusal.kind === 'busy' && tried.chargeCents === 0 && index < route.candidates.length - 1) continue;
              if (tried.chargeCents > 0) costCents = costCents === null || tried.costCents === null ? null : costCents + tried.costCents;
              failure = tried.refusal.message;
              break;
            }
            costCents = costCents === null || tried.costCents === null ? null : costCents + tried.costCents;
            usage = tried.usage;
            canceled = !!tried.canceled;
            failure = tried.message;
            break;
          }
        } finally {
          await target.release().catch((error: unknown) => options.onProblem?.(`Image ${id}: its model token wasn't revoked: ${String(error)}`));
        }
      } catch (error) {
        await settle('failed');
        throw error;
      }
      if (!made) {
        await settle(canceled ? 'canceled' : 'failed');
        throw new ToolError(failure ?? "No image was made. Try again.");
      }
      await settle('finished');

      const saved = await save(made.bytes, made.kind, saveTo, at).catch((error: unknown) => {
        const paid = costCents === null ? '' : ` (it cost $${(costCents / 100).toFixed(2)})`;
        throw new ToolError(`The image was made${paid} but couldn't be saved: ${error instanceof Error ? error.message : String(error)}`);
      });
      const dimensions = made.kind === 'png' ? pngSize(made.bytes) : null;
      if (saved.nodeId) {
        options.notice?.(
          generatedImageNotice({
            path: saved.path,
            nodeId: saved.nodeId,
            created: saved.created,
            before: saved.before,
            chatFiles: saved.chatFiles,
            image: { mediaType: MEDIA_TYPES[made.kind], size: made.bytes.length, width: dimensions?.width ?? null, height: dimensions?.height ?? null },
          }),
        );
      }

      // Into the design too, through design_add_asset's own work, when its rule lets this caller add assets.
      let designAsset: { src: string; name: string } | null = null;
      let designNote: string | null = null;
      if (designPath) {
        const ruled = await options.design!.rule(designPath, input);
        if (ruled.rule !== 'allowed') {
          designNote = ruled.refusal
            ? `Not added to ${designPath}: ${ruled.refusal}`
            : `Not added to ${designPath}: adding an image there ${ruled.rule === 'ask' ? 'asks first' : 'is off'} here. Add it with design_add_asset, from ${saved.path}.`;
        } else {
          try {
            designAsset = await options.design!.addAsset({ path: designPath, name: splitPath(saved.path).name, from: saved.path });
          } catch (error) {
            designNote = `Not added to ${designPath}: ${error instanceof Error ? error.message : String(error)}`;
          }
        }
      }

      const shown = options.seesImages && made.bytes.length <= SHOWN_IMAGE_BYTES && (!dimensions || (dimensions.width <= SHOWN_IMAGE_SIDE && dimensions.height <= SHOWN_IMAGE_SIDE));
      const notes = [saved.note, designNote, shown || !options.seesImages ? null : "The image is larger than 5 MiB or 8,000 pixels a side, so it isn't shown here."].filter(
        (note): note is string => !!note,
      );
      const answer = {
        path: saved.path,
        ...(saved.url ? { url: saved.url } : {}),
        version: saved.version,
        created: saved.created,
        size,
        ...(dimensions ? { width: dimensions.width, height: dimensions.height } : {}),
        bytes: made.bytes.length,
        model: made.candidate.model,
        costCents: costCents === null ? null : cents(costCents),
        ...(designAsset ? { designAsset } : {}),
        ...(notes.length ? { note: notes.join(' ') } : {}),
      };
      return {
        content: [json(answer), ...(shown ? [{ type: 'image' as const, data: made.bytes.toString('base64'), mimeType: MEDIA_TYPES[made.kind] }] : [])],
      };
    },
  };
}
