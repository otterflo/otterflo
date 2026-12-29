import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { isApiError } from "@/lib/http/errors";
import { accessRequestsApi, openRequestFromConflict, type AccessRequest } from "./access-requests";
import { errorText, firstName } from "./format";

/*
 * In place of the message box, for someone a chat is shared with to read: who shared it that way, and
 * one click to ask them for more. A request they made shows as waiting, and can be taken back.
 */

/** What the bar says; `open` is the request that waits for an answer, which it offers to take back. */
export function viewOnlyWords(creatorName: string | null | undefined, request: AccessRequest | null): { words: string; open: AccessRequest | null } {
  const creator = creatorName?.trim() ? firstName(creatorName) : null;
  if (request?.status === "open") return { words: `Asked ${creator ?? "its creator"} to let you reply`, open: request };
  return { words: `${creator ?? "Its creator"} shared this to read`, open: null };
}

export function ViewOnlyBar({ chatId, creatorName }: { chatId: string; creatorName: string | null }) {
  const [request, setRequest] = useState<{ chatId: string; value: AccessRequest | null } | null>(null);
  // The chat it asks for right now: another chat may be on screen before the answer comes.
  const [busy, setBusy] = useState<string | null>(null);
  const { words, open } = viewOnlyWords(creatorName, request?.chatId === chatId ? request.value : null);

  const ask = async () => {
    setBusy(chatId);
    try {
      setRequest({ chatId, value: await accessRequestsApi.request(chatId, { access: "reply" }) });
    } catch (error) {
      // One open already, from another tab or device: that one shows.
      const known = openRequestFromConflict(error);
      if (known) setRequest({ chatId, value: known });
      else toast.error("Couldn't ask to reply", { description: errorText(error) });
    } finally {
      setBusy(null);
    }
  };
  const withdraw = async (pending: AccessRequest) => {
    setBusy(chatId);
    try {
      await accessRequestsApi.withdraw(chatId, pending.id);
      setRequest({ chatId, value: null });
    } catch (error) {
      // Answered or expired meanwhile.
      if (isApiError(error, "conflict")) setRequest({ chatId, value: null });
      else toast.error("Couldn't cancel the request", { description: errorText(error) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div data-slot="view-only" className="flex min-h-12 shrink-0 items-center gap-3 rounded-[16px] bg-muted py-2 pr-2.5 pl-4">
      <p {...CUT} role="status" onPointerEnter={showCutText} className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
        {words}
      </p>
      {/* One button, whose words change: the focus stays on it. */}
      <Button
        variant={open ? "ghost" : "outline"}
        aria-label={open ? "Cancel the request" : undefined}
        loading={busy === chatId}
        onClick={() => void (open ? withdraw(open) : ask())}
      >
        {open ? "Cancel" : "Ask to reply"}
      </Button>
    </div>
  );
}
