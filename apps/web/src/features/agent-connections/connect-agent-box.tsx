import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { ArrowDown01Icon, Copy01Icon, HugeiconsIcon, LaptopProgrammingIcon, LockIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo } from "@/lib/agents";
import { at } from "@/lib/links";
import { isDesktop } from "@/features/desktop/bridge";
import { connectLines, workspaceMcpUrl } from "./connect-lines";

/*
 * Settings › API keys and agents › "Connect an agent" (contracts/agents-anywhere.md, "Signing
 * agents in"): agents sign in to the workspace with the person's own account, so no key goes in
 * them. In the Otterflo app on a Mac, its Agents card connects them (it writes each agent's file);
 * anywhere else, the workspace's address and each agent's command or config entry, with Copy.
 */

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`Copied the ${what}`);
  } catch {
    toast.error(`Couldn't copy the ${what}`, { description: "Select it and copy it by hand." });
  }
}

export function ConnectAgentBox({ apiUrl, workspaceId, workspaceSlug }: { apiUrl: string; workspaceId: string; workspaceSlug: string }) {
  const desktop = isDesktop();
  const [elsewhere, setElsewhere] = useState(!desktop);
  return (
    <div className="flex flex-col rounded-xl border border-border">
      {desktop ? (
        <div className="flex items-center gap-3 px-3.5 py-3">
          <span aria-hidden className="flex size-[30px] shrink-0 items-center justify-center rounded-md bg-tint text-primary">
            <HugeiconsIcon icon={LaptopProgrammingIcon} strokeWidth={1.6} className="size-[18px]" />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm font-medium">On this computer, turn agents on in the Agents card</span>
            <span className="text-xs text-muted-foreground">The Otterflo app sets up Claude Code, Codex, Cursor and the others in your workspace folder. Each signs in once.</span>
          </div>
          <Link {...at.settings("this-mac")} className={cn(buttonVariants({ size: "sm" }))}>
            Open This computer
          </Link>
        </div>
      ) : null}
      {desktop ? (
        <button
          type="button"
          aria-expanded={elsewhere}
          onClick={() => setElsewhere((open) => !open)}
          className="flex h-9 items-center gap-1.5 border-t border-border px-3.5 text-left text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden className={cn("size-3.5 transition-transform", elsewhere && "rotate-180")} />
          An agent somewhere else, or on a server
        </button>
      ) : null}
      {elsewhere ? <ByHand apiUrl={apiUrl} workspaceId={workspaceId} workspaceSlug={workspaceSlug} bordered={desktop} /> : null}
    </div>
  );
}

function ByHand({ apiUrl, workspaceId, workspaceSlug, bordered }: { apiUrl: string; workspaceId: string; workspaceSlug: string; bordered: boolean }) {
  const lines = connectLines(apiUrl, workspaceId, workspaceSlug);
  const [picked, setPicked] = useState(lines[0]!.agent);
  const line = lines.find((one) => one.agent === picked) ?? lines[0]!;
  const url = workspaceMcpUrl(apiUrl, workspaceId);
  return (
    <div className={cn("flex flex-col", bordered && "border-t border-border")}>
      <div className="flex items-center gap-3 border-b border-border px-3.5 py-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-xs text-muted-foreground">This workspace's MCP address</span>
          <code className="truncate font-mono text-[12.5px] text-foreground">{url}</code>
        </div>
        <Button variant="outline" size="sm" onClick={() => void copy(url, "address")}>
          <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3" />
          Copy
        </Button>
      </div>
      <div role="tablist" aria-label="Agents" className="flex flex-wrap gap-1 border-b border-border px-2.5 py-2">
        {lines.map((one) => (
          <button
            key={one.agent}
            type="button"
            role="tab"
            aria-selected={one.agent === line.agent}
            onClick={() => setPicked(one.agent)}
            className={cn(
              "flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
              one.agent === line.agent ? "bg-tint text-tint-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            <AgentLogo agent={{ id: one.agent, logo: one.logo }} size={16} />
            {one.name}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={line.name} className="flex flex-col gap-2 px-3.5 py-3">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {line.kind === "command" ? "Run in a terminal" : <>Add to <code className="font-mono text-[11.5px] text-foreground">{line.file}</code></>}
          </span>
          <Button variant="outline" size="sm" onClick={() => void copy(line.text, line.kind === "command" ? "command" : "entry")}>
            <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3" />
            Copy
            <span className="sr-only"> the {line.name} {line.kind === "command" ? "command" : "entry"}</span>
          </Button>
        </div>
        <pre className="rounded-md border border-border bg-muted px-3 py-2.5 font-mono text-xs leading-[18px] whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">
          {line.text}
        </pre>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Tooltip>
            <TooltipTrigger render={<span tabIndex={0} className="inline-flex outline-none" />}>
              <HugeiconsIcon icon={LockIcon} strokeWidth={1.75} aria-label="How it signs in" className="size-3.5 shrink-0" />
            </TooltipTrigger>
            <TooltipContent className="h-auto max-w-72 py-1.5 whitespace-normal">
              It signs in with your Otterflo account in the browser, and works as you, with your rules and approvals. No key goes in the agent.
            </TooltipContent>
          </Tooltip>
          {line.then}
        </span>
      </div>
    </div>
  );
}
