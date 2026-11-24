/**
 * What a failed source request means for the screen (contracts/data-sources.md, "Errors"): a
 * query the check refused, one Postgres refused, a source to test first, a folder the person
 * can't open, or no runner in time. Only the last ones are worth trying again as they are.
 */
import { isApiError } from "@/lib/http/errors";
import type { Source, SourceCheck } from "./api";

export type ErrorKind = "check" | "database" | "timeout" | "untested" | "forbidden" | "gone" | "unavailable" | "network" | "other";

export interface DescribedError {
  kind: ErrorKind;
  message: string;
  /** Trying again as it is can work: the runner or the network may answer next time. */
  retry: boolean;
}

export function describeError(error: unknown): DescribedError {
  if (!isApiError(error)) {
    return { kind: "other", message: error instanceof Error && error.message ? error.message : "Something went wrong. Try again.", retry: true };
  }
  const details = (error.body as { error?: { details?: { reason?: string } } } | undefined)?.error?.details;
  switch (error.code) {
    case "invalid":
      if (details?.reason === "database") return { kind: "database", message: error.message, retry: false };
      if (details?.reason === "timeout") return { kind: "timeout", message: error.message, retry: true };
      return { kind: "check", message: error.message, retry: false };
    case "conflict":
      return { kind: "untested", message: error.message, retry: false };
    case "forbidden":
      return { kind: "forbidden", message: error.message, retry: false };
    case "not_found":
      return { kind: "gone", message: error.message, retry: false };
    case "network_error":
      return { kind: "network", message: error.message, retry: true };
    default:
      return { kind: error.status >= 500 ? "unavailable" : "other", message: error.message, retry: error.status >= 500 || error.status === 0 };
  }
}

/** What went wrong with a request, as one sentence. */
export function queryErrorText(error: unknown): string {
  return describeError(error).message;
}

/** The last test as the source keeps it between visits: its status and its first sentence. */
export function savedCheck(source: Pick<Source, "status" | "statusMessage" | "tables">): SourceCheck | null {
  if (source.status === "untested") return null;
  const message = source.statusMessage;
  return {
    status: source.status,
    message,
    problems: (source.status === "refused" || source.status === "unreachable") && message ? [message] : [],
    warnings: source.status === "warning" && message ? [message] : [],
    serverVersion: null,
    tables: source.tables,
  };
}
