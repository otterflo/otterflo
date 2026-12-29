import { isApiError } from "@/lib/http/errors";

/** Null for what isn't there, or not for this person. Anything else that goes wrong can be tried again. */
export const ifReadable = <T>(answer: Promise<T>): Promise<T | null> =>
  answer.catch((error: unknown) => {
    if (isApiError(error, "not_found") || isApiError(error, "forbidden")) return null;
    throw error;
  });
