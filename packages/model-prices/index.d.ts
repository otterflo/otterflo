/** US dollars per million tokens. */
export interface Rates {
  readonly input: number;
  readonly output: number;
  /** Input read from the provider's prompt cache. Null: it costs the input price. */
  readonly cachedInput: number | null;
}

/** Higher rates for a call whose input is over `over` tokens: the whole call counts at them. */
export interface LongContext {
  readonly over: number;
  readonly rates: Rates;
}

/** A price the provider announced, from its day (YYYY-MM-DD, UTC): its rates and its long-context tier replace the model's. */
export interface PriceChange {
  readonly from: string;
  readonly rates: Rates;
  readonly longContext: LongContext | null;
}

/** One model the table prices, as `<provider>/<id>`. */
export interface ModelPrice {
  readonly provider: string;
  readonly id: string;
  /** The day its price was read from the provider's page (YYYY-MM-DD). */
  readonly checked: string;
  readonly rates: Rates;
  readonly longContext: LongContext | null;
  /** Oldest first. */
  readonly changes: readonly PriceChange[];
  /** The model sees images (contracts/agent-runs.md, "Images in a run"). */
  readonly images: boolean;
}

/** One image model generate_image can use (contracts/model-routing.md, "Images"), priced by the API alone. */
export interface ImageModelPrice {
  readonly provider: string;
  readonly id: string;
  readonly checked: string;
  /** Input; text and thinking output; the image's own tokens. */
  readonly rates: { readonly input: number; readonly output: number; readonly image: number };
  /** What one image of each size counts as, in image tokens. */
  readonly imageTokens: { readonly '1K': number; readonly '2K': number; readonly '4K': number };
  /** The most a call writes, image, text and thinking together: the only bound on its worst case. */
  readonly maxOutputTokens: number;
}

/**
 * One transcription model dictation can use (contracts/product-api.md, "Dictation"), billed by the
 * length of its audio, not by tokens.
 */
export interface TranscriptionModelPrice {
  readonly provider: string;
  readonly id: string;
  readonly checked: string;
  /** US dollars per minute of audio, counted to the second's fraction. */
  readonly dollarsPerMinute: number;
}

export interface PriceFile {
  readonly about: string;
  /** Each provider's pricing page, by provider id. */
  readonly sources: Readonly<Record<string, string>>;
  readonly cacheWrites: {
    readonly about: string;
    /** The providers whose APIs write the prompt cache at a price. */
    readonly providers: readonly string[];
    /** Input written for five minutes costs this many times the input price. */
    readonly fiveMinutes: number;
    /** For an hour: the dearest, which a call's worst case reserves its input at. */
    readonly oneHour: number;
    readonly checked: string;
  };
  readonly webSearches: {
    readonly about: string;
    /** One search on the provider's side, in US dollars, by provider. */
    readonly dollars: Readonly<Record<string, number>>;
    readonly checked: string;
  };
  readonly models: readonly ModelPrice[];
  readonly imageModels: readonly ImageModelPrice[];
  readonly transcriptionModels: readonly TranscriptionModelPrice[];
}

declare const prices: PriceFile;
export default prices;
