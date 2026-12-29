import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Cancel01Icon, GithubIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useConnectGithub, useGithubAccount } from "./api";
import { useGithubComingBack } from "./coming-back";
import { connectBarVariant, hideConnectBar, readConnectBarHiddenUntil, type ConnectBarVariant } from "./connect-bar-state";

/**
 * One quiet line where somebody comments on code (contracts/github-accounts.md, "Web"): "Comment and
 * review as yourself" with Connect GitHub and × (hidden on this device for 30 days), or "Your GitHub
 * sign-in ended" with Connect again. Nothing when connected, while the account loads, or when sign-in
 * isn't available here. `returnTo` is the page to come back to, a path starting `/w/`.
 */
export function ConnectGithubBar({ returnTo, className }: { returnTo: string; className?: string }) {
  useGithubComingBack();
  const account = useGithubAccount();
  const connect = useConnectGithub();
  const [hiddenUntil, setHiddenUntil] = useState(readConnectBarHiddenUntil);
  const variant = connectBarVariant(account.data, hiddenUntil, Date.now());
  if (!variant) return null;
  return (
    <GithubConnectBar
      variant={variant}
      connecting={connect.pending}
      onConnect={() => connect.start(returnTo)}
      onHide={() => setHiddenUntil(hideConnectBar(Date.now()))}
      className={className}
    />
  );
}

/** The line itself: GitHub's mark, the words, the link and (not connected) ×. It asks for nothing the page needs, so it is never a filled button. */
export function GithubConnectBar({
  variant,
  connecting,
  onConnect,
  onHide,
  className,
}: {
  variant: ConnectBarVariant;
  connecting: boolean;
  onConnect: () => void;
  onHide: () => void;
  className?: string;
}) {
  const text = variant === "connect" ? "Comment and review as yourself" : "Your GitHub sign-in ended";
  return (
    <div role="region" aria-label="Your GitHub account" data-variant={variant} className={cn("flex min-h-7 min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground", className)}>
      <HugeiconsIcon icon={GithubIcon} strokeWidth={1.75} aria-hidden className="mr-0.5 size-3.5 shrink-0" />
      <p className="min-w-0">{text}</p>
      <Button variant="ghost" loading={connecting} onClick={onConnect} className="px-2 text-link hover:text-link focus-visible:text-link">
        {variant === "connect" ? "Connect GitHub" : "Connect again"}
      </Button>
      {variant === "connect" ? (
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Hide for 30 days" onClick={onHide} className="-ml-2" />}>
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-3" />
          </TooltipTrigger>
          <TooltipContent>Hide for 30 days</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
}
