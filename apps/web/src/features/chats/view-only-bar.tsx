import { useState } from "react";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { Clock01Icon, HugeiconsIcon, ViewIcon } from "@otterflo/ui/lib/icons";
import { initials } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { accessRequestsApi, openRequestFromConflict, type AccessRequest } from "./access-requests";
import { viewOnlyBar } from "./no-access-view";

/*
 * In place of the composer, for someone a chat is shared with to view (W32): that they can read,
 * not reply, and a one-click request to the creator for reply access. A request they made shows
 * as waiting, with Cancel.
 */
export function ViewOnlyBar({ chatId, creatorName }: { chatId: string; creatorName: string | null }) {
  const [request, setRequest] = useState<{ chatId: string; value: AccessRequest | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const current = request && request.chatId === chatId ? request.value : null;
  const bar = viewOnlyBar(creatorName, current);

  const ask = async () => {
    setBusy(true);
    try {
      setRequest({ chatId, value: await accessRequestsApi.request(chatId, { access: "reply" }) });
    } catch (error) {
      const open = openRequestFromConflict(error);
      if (open) setRequest({ chatId, value: open });
      else toast.error("Couldn't ask for reply access", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setBusy(false);
    }
  };
  const withdraw = async (pending: AccessRequest) => {
    setBusy(true);
    try {
      await accessRequestsApi.withdraw(chatId, pending.id);
      setRequest({ chatId, value: null });
    } catch (error) {
      // Answered or expired meanwhile.
      if (isApiError(error, "conflict")) setRequest({ chatId, value: null });
      else toast.error("Couldn't cancel the request", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-14 shrink-0 items-center gap-3 rounded-xl border border-border bg-sidebar pr-2.5 pl-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background">
        <HugeiconsIcon icon={ViewIcon} strokeWidth={1.5} aria-hidden className="size-4 text-foreground" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium text-foreground">{bar.title}</span>
        <span className="truncate text-xs text-muted-foreground">{bar.line}</span>
      </span>
      {bar.action.kind === "pending" ? (
        <>
          <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground" role="status">
            <HugeiconsIcon icon={Clock01Icon} strokeWidth={2} aria-hidden className="size-3.5 text-warning" />
            {bar.action.label}
          </span>
          <Button variant="outline" loading={busy} onClick={() => bar.action.kind === "pending" && void withdraw(bar.action.request)}>
            Cancel request
          </Button>
        </>
      ) : (
        <Button variant="outline" loading={busy} onClick={() => void ask()} className="pl-1.5">
          {creatorName ? (
            <Avatar size="2xs" aria-hidden data-icon="inline-start">
              <AvatarFallback className="text-[8px] leading-2.5">{initials(creatorName).slice(0, 1)}</AvatarFallback>
            </Avatar>
          ) : null}
          {bar.action.label}
        </Button>
      )}
    </div>
  );
}
