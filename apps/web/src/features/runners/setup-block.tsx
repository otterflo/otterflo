import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Segmented } from "@otterflo/ui/components/segmented";
import { toast } from "@otterflo/ui/components/sonner";
import { AppleIcon, ComputerTerminal01Icon, Copy01Icon, CubeIcon, HugeiconsIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { exportParts, SETUP_PLATFORMS, setupLines, setupScript, type SetupLine, type SetupPlatform } from "./setup-commands";

/*
 * The commands that start a runner: macOS, Linux or Docker over one dark
 * block, the same in light and dark, with Copy all. Comments are gray, variable names blue.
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
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
          label="The machine"
          value={platform}
          onChange={setPlatform}
          items={SETUP_PLATFORMS.map(({ id, label }) => ({ value: id, label, icon: ICONS[id] }))}
        />
        <Button variant="outline" size="sm" onClick={() => copyText(setupScript(platform, apiUrl, token), "Commands")}>
          <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3" />
          Copy all
        </Button>
      </div>
      <CodeLines lines={lines} />
    </div>
  );
}

/** A dark block of commands: gray comments, blue variable names, a gap between groups. */
export function CodeLines({ lines, className }: { lines: readonly SetupLine[]; className?: string }) {
  return (
    <pre
      className={cn(
        "overflow-x-auto rounded-lg bg-commands px-4 py-3.5 font-mono text-xs leading-[23px] text-commands-foreground",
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
