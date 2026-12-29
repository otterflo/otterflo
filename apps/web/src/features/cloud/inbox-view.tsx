import { useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { HugeiconsIcon, Tick02Icon, UnavailableIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { ItemBody, ItemFooter, ItemSheet } from "@/features/inbox/item-page";
import { MainAnswer, OtherAnswer, useAnswer } from "@/features/inbox/item-parts";
import type { InboxViewProps } from "@/features/inbox/rows";
import { cloudLimitEffects, cloudLimitsApi, cloudLimitsKeys, cloudLimitUntil, cloudLimitWho, type CloudLimitRow } from "./limit-notices";

/*
 * This server used up what its plan allows: what stopped, what keeps working, until when, and who can
 * change the plan. Done (⌘↵) puts it away for the person, and the limit holds as before.
 */
export function CloudLimitView({ item: { notice, hosted }, line, onAnswered }: InboxViewProps<CloudLimitRow>) {
  const { workspace } = useActiveWorkspace();
  const client = useQueryClient();
  const { answer, answering, state } = useAnswer(onAnswered);
  const { stops, works } = cloudLimitEffects(notice);
  const { manageUrl } = notice;
  const done = () =>
    void answer("done", () => cloudLimitsApi.markDone(workspace.id, [notice.id]), {
      failed: "Couldn't mark it done",
      settled: () => void client.invalidateQueries({ queryKey: cloudLimitsKeys.all(workspace.id) }),
    });

  return (
    <ItemBody title={line.title} tag={line.tag} detail={cloudLimitUntil(notice)}>
      <ItemSheet>
        <ul aria-label="What it means" className="flex flex-col gap-2.5 text-base leading-[26px] text-foreground">
          <Effect icon={UnavailableIcon} className="text-destructive">
            {stops}
          </Effect>
          <Effect icon={Tick02Icon} className="text-success">
            {works}
          </Effect>
        </ul>
        <ItemFooter note={cloudLimitWho(notice, { hosted })}>
          <MainAnswer {...state("done")} onClick={done}>
            Done
          </MainAnswer>
          {!hosted && notice.canManage && manageUrl ? (
            <OtherAnswer disabled={answering !== null} onClick={() => window.open(manageUrl, "_blank", "noopener")}>
              Change the plan
            </OtherAnswer>
          ) : null}
        </ItemFooter>
      </ItemSheet>
    </ItemBody>
  );
}

function Effect({ icon, className, children }: { icon: IconSvgElement; className: string; children: ReactNode }) {
  return (
    <li className="flex min-w-0 items-start gap-2.5">
      <HugeiconsIcon icon={icon} strokeWidth={2} aria-hidden className={cn("mt-[5px] size-4 shrink-0", className)} />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </li>
  );
}
