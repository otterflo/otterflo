import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Cancel01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { gitPreview } from "@/features/github/git-preview";
import { useConnectGithub, useGithubAccount } from "./api";
import { useGithubComingBack } from "./coming-back";
import { connectBarVariant, hideConnectBar, readConnectBarHiddenUntil, type ConnectBarVariant } from "./connect-bar-state";

/**
 * The bar the pull request page places under its header (G5, contracts/github-accounts.md, "Web"):
 * "Comment and review as yourself" with Connect GitHub and × (hidden on this device for 30 days),
 * or "Your GitHub sign-in ended" with Connect again. Nothing when connected, while the account
 * loads, or when sign-in isn't available here; nothing at all until git parity ships
 * (`gitPreview`). `returnTo` is the page to come back to, a path starting `/w/`.
 */
export function ConnectGithubBar({ returnTo }: { returnTo: string }) {
  if (!gitPreview()) return null;
  return <ConnectGithubBarShown returnTo={returnTo} />;
}

function ConnectGithubBarShown({ returnTo }: { returnTo: string }) {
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
    />
  );
}

/** The 40 tinted row itself: GitHub's mark, the line, the button and (not connected) ×. */
export function GithubConnectBar({
  variant,
  connecting,
  onConnect,
  onHide,
}: {
  variant: ConnectBarVariant;
  connecting: boolean;
  onConnect: () => void;
  onHide: () => void;
}) {
  const text = variant === "connect" ? "Comment and review as yourself" : "Your GitHub sign-in ended";
  return (
    <div
      role="region"
      aria-label="Your GitHub account"
      data-variant={variant}
      className="flex h-10 shrink-0 items-center gap-2.5 border-b border-primary/17 bg-tint pr-2 pl-4"
    >
      <ProviderTile provider="github" size={16} />
      <p className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{text}</p>
      <Button loading={connecting} onClick={onConnect}>
        {variant === "connect" ? "Connect GitHub" : "Connect again"}
      </Button>
      {variant === "connect" ? (
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Hide for 30 days" onClick={onHide} />}>
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-3" />
          </TooltipTrigger>
          <TooltipContent>Hide for 30 days</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
}
