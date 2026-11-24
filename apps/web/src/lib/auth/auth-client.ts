import { apiKeyClient } from "@better-auth/api-key/client";
import { emailOTPClient, organizationClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { env } from "@/env";

/**
 * Better Auth client: email and password, email codes (onboarding's sign-up, contracts/onboarding.md),
 * Google when the API enables it, sessions, the active workspace (`organization.setActive`) and API keys. The session is a cookie
 * set by the API, so every request includes credentials.
 */
export const authClient = createAuthClient({
  baseURL: `${env.apiUrl}/api/auth`,
  fetchOptions: { credentials: "include" },
  plugins: [organizationClient(), apiKeyClient(), emailOTPClient()],
});

export type AuthClient = typeof authClient;

/** A sentence for a Better Auth error, for forms and toasts. */
export function authErrorMessage(
  error: { code?: string; message?: string; status?: number } | null | undefined,
  fallback = "Something went wrong. Try again.",
): string {
  if (!error) return fallback;
  switch (error.code) {
    case "INVALID_EMAIL_OR_PASSWORD":
      return "Incorrect email or password.";
    case "USER_ALREADY_EXISTS":
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
      return "An account with this email already exists. Sign in instead.";
    case "PASSWORD_TOO_SHORT":
      return "That password is too short.";
    case "PASSWORD_TOO_LONG":
      return "That password is too long.";
    case "INVALID_EMAIL":
      return "Enter a valid email address.";
    case "INVALID_OTP":
      return "That code isn't right. Check the latest email.";
    case "OTP_EXPIRED":
      return "That code has expired. Send a new one.";
    case "TOO_MANY_ATTEMPTS":
      return "Too many tries with that code. Send a new one.";
    default:
      return error.message || fallback;
  }
}
