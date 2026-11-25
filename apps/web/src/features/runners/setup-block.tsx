import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { AppleIcon, ComputerTerminal01Icon, Copy01Icon, CubeIcon, HugeiconsIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { exportParts, SETUP_PLATFORMS, setupLines, setupScript, type SetupLine, type SetupPlatform } from "./setup-commands";

/*
 * The commands that start a runner (W100, step 3): macOS, Linux and Docker tabs over one dark
 * block, the same in light and dark, with Copy all. Comments are grey, variable names blue.
 */

const ICONS: Record<SetupPlatform, IconSvgElement> = { macos: AppleIcon, linux: ComputerTerminal01Icon, docker: CubeIcon };

export function copyText(text: string, what: string) {
  void navigator.clipboard
    .writeText(text)
    .then(() => toast.success(`${what} copied`))
    .catch(() => toast.error(`Couldn't copy the ${what.toLowerCase()}. Select it instead.`));
}

export function SetupBlock({ apiUrl, token }: { apiUrl: string; token: string | null }) {
  const [platform, setPlatform] = useState<SetupPlatform>(() =>
    typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent) ? "macos" : "linux",
  );
  const lines = setupLines(platform, apiUrl, token);
  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-border">
      <div className="flex h-10 items-center justify-between gap-2 border-b border-border bg-background pr-1.5 pl-1">
        <Tabs value={platform} onValueChange={(value) => setPlatform(value as SetupPlatform)}>
          <TabsList variant="line" className="h-10 gap-1">
            {SETUP_PLATFORMS.map((item) => (
              <TabsTrigger key={item.id} value={item.id} className="gap-1.5 px-2.5">
                <HugeiconsIcon icon={ICONS[item.id]} strokeWidth={1.75} aria-hidden className="size-3.5" />
                {item.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <Button variant="outline" size="sm" onClick={() => copyText(setupScript(platform, apiUrl, token), "Commands")}>
          <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3" />
          Copy all
        </Button>
      </div>
      <CodeLines lines={lines} />
    </div>
  );
}

/** A dark block of commands: grey comments, blue variable names, a gap between groups. */
export function CodeLines({ lines, className }: { lines: readonly SetupLine[]; className?: string }) {
  return (
    <pre
      className={cn(
        "overflow-x-auto bg-[#0E0F12] px-4 py-3.5 font-mono text-xs leading-[23px] text-[#E8E8EC] dark:bg-[#121314]",
        className,
      )}
    >
      {lines.map((line, index) => {
        if (line.kind === "blank") return <span key={index} className="block h-2" />;
        if (line.kind === "comment") {
          return (
            <span key={index} className="block text-[#8E8E96]">
              # {line.text}
            </span>
          );
        }
        const parts = exportParts(line.text);
        return (
          <span key={index} className="block whitespace-pre">
            {parts ? (
              <>
                {parts.before}
                <span className="text-[#9BABFD]">{parts.name}</span>
                {parts.after}
              </>
            ) : (
              line.text
            )}
          </span>
        );
      })}
    </pre>
  );
}
