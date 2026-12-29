import { Link } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { Tag } from "@otterflo/ui/components/tag";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Copy01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { at } from "@/lib/links";
import type { TreeNode } from "@/lib/tree/tree-state";
import { frontMatterLines, skillMarkdown } from "./agents-list";
import type { SkillDetail } from "./types";

/** The SKILL.md as it is: its front matter, with the keys agents don't get marked, and its text. */
export function SkillText({ skill, file }: { skill: SkillDetail; file: TreeNode | null }) {
  const lines = frontMatterLines(skill.frontMatter, skill.droppedKeys);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(skillMarkdown(skill));
      toast.success("Copied the SKILL.md");
    } catch {
      toast.error("Couldn't copy it");
    }
  };
  return (
    <section aria-label="SKILL.md" className="flex min-w-0 flex-col overflow-clip rounded-xl border border-line-raised bg-card">
      <header className="flex h-11 items-center gap-2 border-b border-border pr-2 pl-4">
        <code className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">SKILL.md</code>
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Copy the SKILL.md" onClick={() => void copy()} />}>
            <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.5} />
          </TooltipTrigger>
          <TooltipContent>Copy the SKILL.md</TooltipContent>
        </Tooltip>
      </header>
      <div dir="auto" className="px-4 py-3 font-mono text-[12px] leading-[18px] wrap-anywhere whitespace-pre-wrap">
        {lines.length ? (
          <>
            <div className="text-muted-foreground">---</div>
            {lines.map((line) => (
              <div key={line.key} className="flex flex-wrap items-baseline gap-x-2">
                <span className={line.dropped ? "text-muted-foreground" : undefined}>{line.text}</span>
                {line.dropped ? (
                  <Tag tone="gray" size="row" className="font-sans">
                    Agents don't get this
                  </Tag>
                ) : null}
              </div>
            ))}
            <div className="pb-[18px] text-muted-foreground">---</div>
          </>
        ) : null}
        {skill.instructions}
      </div>
      {file && skill.canEdit ? (
        <p className="border-t border-border px-4 py-2.5 text-[13px] leading-[18px] text-muted-foreground">
          To change it as text,{" "}
          <Link {...at.file(file)} className="rounded-sm text-link outline-none hover:underline focus-visible:underline">
            open the file
          </Link>
          .
        </p>
      ) : null}
    </section>
  );
}
