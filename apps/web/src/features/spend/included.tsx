import { Link } from "@tanstack/react-router";
import { toast } from "@otterflo/ui/components/sonner";
import { isApiError } from "@/lib/http/errors";
import { at } from "@/lib/links";

/*
 * Included AI (contracts/spend.md, "Included AI"): a run on the deployment's included models is
 * refused with `403 included_spent` once the month's allowance or the day's cap is used up. No one
 * can raise it, so there is nothing to ask for: the way on is a model provider of the workspace's
 * own, in Settings · Models.
 */

/** The refusal's sentence when an error is `included_spent`, else null. */
export function includedSpentMessage(error: unknown): string | null {
  return isApiError(error, "included_spent") ? error.message || "This month's included AI is used up. Add your own key in Settings." : null;
}

/** The link to the model providers, under an `included_spent` sentence. */
export function ModelProvidersLink({ className }: { className?: string }) {
  return (
    <Link {...at.settings("models")} className={className ?? "font-medium text-link outline-none hover:underline focus-visible:underline"}>
      Settings › Model providers
    </Link>
  );
}

/** A toast with the refusal and a way to the model providers. Answers false for other errors. */
export function toastIncludedSpent(error: unknown, openModels: () => void): boolean {
  const message = includedSpentMessage(error);
  if (!message) return false;
  toast.error(message, { duration: 15_000, action: { label: "Model providers", onClick: openModels } });
  return true;
}

/** The refusal in place, for screens with room for a line: the sentence and the link. */
export function IncludedSpentNote({ message }: { message: string }) {
  return (
    <p className="text-xs text-destructive">
      {message} <ModelProvidersLink />
    </p>
  );
}
