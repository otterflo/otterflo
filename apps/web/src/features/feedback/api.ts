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

/** The most characters a message may have, what it carries along included (the API's limit). */
export const MESSAGE_MAX_CHARS = 5000;

/** Something from the app the person sends along, such as a chat answer they report. */
export interface FeedbackAttachment {
  /** What it is, as the form's chip and the message say it: "The answer". */
  label: string;
  text: string;
}

/**
 * The person's message with what they sent along under it, after a line naming it, cut so the
 * whole fits the limit. Nothing goes along that the form didn't show them.
 */
export function withAttachment(message: string, attachment: FeedbackAttachment | null): string {
  const typed = message.trim();
  const text = attachment?.text.trim();
  if (!attachment || !text) return typed;
  const head = `${typed}\n\n--- ${attachment.label} ---\n`;
  const room = MESSAGE_MAX_CHARS - Array.from(head).length;
  if (room < 20) return typed;
  const chars = Array.from(text);
  return head + (chars.length > room ? `${chars.slice(0, room - 1).join("")}…` : text);
}

export const sendFeedback = (input: FeedbackInput) => api.request<FeedbackSent>("POST", "/v1/feedback", input);

export function useSendFeedback() {
  return useMutation({ mutationFn: sendFeedback });
}

/** "0.20.0", or "Development build" while running the dev server. */
export function feedbackVersion(version: string | undefined, dev: boolean): string {
  return dev || !version || version === "0.0.0" ? "Development build" : version;
}
