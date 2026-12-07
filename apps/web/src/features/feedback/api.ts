/** Feedback from the Help menu on hosted Otterflo (contracts/product-api.md, "Feedback (hosted)"). */
import { useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type FeedbackKind = "feedback" | "bug" | "support";

export interface FeedbackInput {
  kind: FeedbackKind;
  message: string;
  workspaceId: string | null;
  page: string | null;
  appVersion: string | null;
  screenshot: { mediaType: string; data: string } | null;
  consoleNote: string | null;
}

export interface FeedbackSent {
  id: string;
  createdAt: string;
}

/** What the form sends: the path without its query or fragment, and only what the person chose to attach. */
export function feedbackInput(form: {
  kind: FeedbackKind;
  message: string;
  workspaceId: string | null;
  pathname: string;
  version: string;
  screenshot: { mediaType: string; data: string } | null;
  note: string | null;
}): FeedbackInput {
  const page = form.pathname.split(/[?#]/)[0] ?? "";
  return {
    kind: form.kind,
    message: form.message.trim(),
    workspaceId: form.workspaceId,
    page: page.startsWith("/") ? page : null,
    appVersion: form.version || null,
    screenshot: form.screenshot ? { mediaType: form.screenshot.mediaType, data: form.screenshot.data } : null,
    consoleNote: form.note?.trim() ? form.note : null,
  };
}

export const sendFeedback = (input: FeedbackInput) => api.request<FeedbackSent>("POST", "/v1/feedback", input);

export function useSendFeedback() {
  return useMutation({ mutationFn: sendFeedback });
}

/** "0.20.0", or "Development build" while running the dev server. */
export function feedbackVersion(version: string | undefined, dev: boolean): string {
  return dev || !version || version === "0.0.0" ? "Development build" : version;
}
