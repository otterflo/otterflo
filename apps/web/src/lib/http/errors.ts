/**
 * Errors from the product API and the storage service. Both answer
 * `{ "error": { "code": "not_found", "message": "…" } }` with the matching HTTP status.
 */

export type ServiceName = "api" | "storage";

const CODE_BY_STATUS: Record<number, string> = {
  400: "invalid",
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  413: "too_large",
  422: "invalid",
};

export class ApiError extends Error {
  override name = "ApiError";
  /** Which service answered. */
  readonly service: ServiceName;
  /** HTTP status, or 0 when the service could not be reached. */
  readonly status: number;
  /** The error code from the body (`not_found`, `name_taken`, …), or one derived from the status. */
  readonly code: string;
  /** The parsed response body, when there was one. */
  readonly body: unknown;
  /**
   * Whether the message is the service's own. When only a status came, mostly from the proxy in front
   * of a service that is away for a moment, the message is a general one of ours.
   */
  readonly spoken: boolean;

  constructor(service: ServiceName, status: number, code: string, message: string, body?: unknown, spoken = true) {
    super(message);
    this.service = service;
    this.status = status;
    this.code = code;
    this.body = body;
    this.spoken = spoken;
  }
}

export function isApiError(error: unknown, code?: string): error is ApiError {
  return error instanceof ApiError && (code === undefined || error.code === code);
}

/** Reads the error body of a failed response. Never throws. */
export async function errorFromResponse(service: ServiceName, response: Response): Promise<ApiError> {
  let body: unknown;
  try {
    const text = await response.text();
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }
  const detail = errorDetail(body);
  const code = detail?.code ?? CODE_BY_STATUS[response.status] ?? (response.status >= 500 ? "server_error" : "error");
  const said = detail?.message;
  return new ApiError(service, response.status, code, said || withoutWords(service, response.status), body, Boolean(said));
}

/** For an answer that is only a status: what a person can do about it, never "502 Bad Gateway". */
function withoutWords(service: ServiceName, status: number): string {
  if (status >= 500) return `${service === "api" ? "Otterflo" : "File storage"} can't be reached right now. Try again in a moment.`;
  if (status === 429) return "That was a lot at once. Try again in a moment.";
  if (status === 413) return "That's too large.";
  return "That didn't work. Try again.";
}

export function networkError(service: ServiceName, cause: unknown): ApiError {
  const name = service === "api" ? "Otterflo" : "file storage";
  const error = new ApiError(service, 0, "network_error", `Can't reach ${name}. Check your connection.`);
  (error as Error).cause = cause;
  return error;
}

function errorDetail(body: unknown): { code?: string; message?: string } | undefined {
  if (!body || typeof body !== "object" || !("error" in body)) return undefined;
  const error = (body as { error: unknown }).error;
  if (!error || typeof error !== "object") return undefined;
  const { code, message } = error as { code?: unknown; message?: unknown };
  return {
    code: typeof code === "string" ? code : undefined,
    message: typeof message === "string" ? message : undefined,
  };
}
