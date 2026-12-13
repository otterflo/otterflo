import { parseParams, writeParamValues, type ParamSpec, type ParamsFile } from "@otterflo/cad";

/*
 * The Dimensions fields: params.json's parameters as number fields (drag the label to scrub),
 * switches and selects. An edit rebuilds the model at once from the edited text, and the text is
 * saved a moment after the last edit, so a drag writes params.json once.
 */

export type ParamValue = number | boolean | string;
export type ParamKind = "number" | "boolean" | "option" | "text";

export function paramKind(spec: ParamSpec): ParamKind {
  if (spec.options && spec.options.length) return "option";
  if (typeof spec.value === "boolean") return "boolean";
  if (typeof spec.value === "number") return "number";
  return "text";
}

/** "cornerRadius" → "Corner radius", when params.json has no label. */
export function paramLabel(name: string, spec: ParamSpec): string {
  if (spec.label?.trim()) return spec.label.trim();
  const words = name
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase();
  return words ? words[0]!.toUpperCase() + words.slice(1) : name;
}

function decimalsOf(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 0;
  const text = String(step);
  if (text.includes("e-")) return Number(text.split("e-")[1]);
  return text.includes(".") ? text.split(".")[1]!.length : 0;
}

/** The step a number field moves by: params.json's, else a hundredth of its range, else 1 (0.1 under 10). */
export function paramStep(spec: ParamSpec): number {
  if (spec.step && spec.step > 0) return spec.step;
  if (typeof spec.min === "number" && typeof spec.max === "number" && spec.max > spec.min) {
    const raw = (spec.max - spec.min) / 100;
    const power = 10 ** Math.floor(Math.log10(raw));
    return power;
  }
  return typeof spec.value === "number" && Math.abs(spec.value) < 10 ? 0.1 : 1;
}

/** Decimals a number field shows: two for millimeters (as drawings do), else the step's. */
export function paramDecimals(spec: ParamSpec): number {
  if (spec.unit === "mm") return Math.max(2, decimalsOf(paramStep(spec)));
  return decimalsOf(paramStep(spec));
}

export function formatParam(spec: ParamSpec, value: number): string {
  return value.toFixed(paramDecimals(spec));
}

/** Within min and max, on the step's grid of decimals (a drag never lands on 2.0000000004). */
export function clampParam(spec: ParamSpec, value: number): number {
  let next = value;
  if (typeof spec.min === "number") next = Math.max(spec.min, next);
  if (typeof spec.max === "number") next = Math.min(spec.max, next);
  const decimals = Math.min(decimalsOf(paramStep(spec)) + 2, 10);
  return Number(next.toFixed(decimals));
}

/** Pixels of drag per step. */
export const SCRUB_PIXELS = 4;

/**
 * The value after dragging a label `dx` pixels from where the drag started: one step per four
 * pixels, ten with Shift, a tenth with Alt; snapped to whole steps from the start.
 */
export function scrubValue(spec: ParamSpec, start: number, dx: number, modifiers: { shift?: boolean; alt?: boolean } = {}): number {
  const factor = modifiers.shift ? 10 : modifiers.alt ? 0.1 : 1;
  const step = paramStep(spec) * factor;
  const steps = Math.trunc(dx / SCRUB_PIXELS);
  return clampParam(spec, start + steps * step);
}

/** Text typed into a number field, as a value: null when it isn't a number. */
export function parseNumberField(spec: ParamSpec, text: string): number | null {
  const cleaned = text.replace(/[^0-9eE+\-.,]/g, "").replace(",", ".");
  if (!cleaned) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? clampParam(spec, value) : null;
}

/** params.json read for fields; a file that doesn't parse has none (the build error says why). */
export function readParams(text: string | undefined): ParamsFile {
  try {
    return parseParams(text);
  } catch {
    return {};
  }
}

/** params.json's text with one value changed, everything else kept. */
export function applyParamEdit(text: string | undefined, name: string, value: ParamValue): string {
  return writeParamValues(text, { [name]: value });
}

type Timers = { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void };

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** How long after the last edit params.json is saved. */
export const PARAMS_SAVE_DELAY = 500;

/**
 * Saves params.json a moment after the last edit. `edit` replaces what's waiting; `flush` saves it
 * now (leaving the view, or before an export); `pending` is the text not saved yet, which the view
 * keeps showing over the file's own until it lands.
 */
export class ParamsWriter {
  private waiting: string | null = null;
  private handle: unknown = null;
  private saving: Promise<void> = Promise.resolve();

  constructor(
    private readonly save: (text: string) => Promise<void>,
    private readonly delay = PARAMS_SAVE_DELAY,
    private readonly timers: Timers = realTimers,
    private readonly onError?: (error: unknown) => void,
  ) {}

  get pending(): string | null {
    return this.waiting;
  }

  edit(text: string): void {
    this.waiting = text;
    if (this.handle !== null) this.timers.clear(this.handle);
    this.handle = this.timers.set(() => {
      this.handle = null;
      void this.flush();
    }, this.delay);
  }

  flush(): Promise<void> {
    if (this.handle !== null) {
      this.timers.clear(this.handle);
      this.handle = null;
    }
    const text = this.waiting;
    if (text === null) return this.saving;
    this.waiting = null;
    this.saving = this.saving
      .then(() => this.save(text))
      .catch((error: unknown) => {
        this.onError?.(error);
      });
    return this.saving;
  }

  /** Drops what's waiting, such as when the file changed under it. */
  cancel(): void {
    if (this.handle !== null) this.timers.clear(this.handle);
    this.handle = null;
    this.waiting = null;
  }
}
