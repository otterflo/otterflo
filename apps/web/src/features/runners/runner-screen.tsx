import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { PageBody } from "@otterflo/ui/components/page-body";
import { ArrowLeft01Icon, ComputerIcon, HugeiconsIcon, Shield01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { Strip } from "@/features/tools/strip";
import { ToolPage, type PagePlace } from "@/features/tools/tool-page";
import { runnersAt, useRunnersPlace } from "./routes";

const RUNNERS: PagePlace = { icon: ComputerIcon, label: "Runners" };

/**
 * Where Runners' pages stand. Under Plugins each has a top row that leads back, with `menu` in it, and scrolls
 * by itself. In Settings the box around it scrolls and holds the top row, so the way back and `menu` stand over
 * the page's own words.
 */
export function RunnerScreen({
  here,
  menu,
  width = "one",
  children,
}: {
  /** The page under the list: "Add a runner", a runner's name. Without it this is the list. */
  here?: PagePlace;
  menu?: ReactNode;
  width?: "one" | "list";
  children: ReactNode;
}) {
  const place = useRunnersPlace();
  const list = runnersAt(place).list();
  if (place === "plugins") {
    return (
      <ToolPage places={here ? [{ ...RUNNERS, render: <Link {...list} /> }, here] : [RUNNERS]} actions={menu}>
        <PageBody width={width}>{children}</PageBody>
      </ToolPage>
    );
  }
  return (
    <ShortcutScope page className="flex flex-1 flex-col items-center px-12 pt-[var(--page-top,52px)] pb-16 @max-[620px]/page:px-6">
      <div className={cn("flex w-full min-w-0 flex-col", width === "one" ? "max-w-[760px]" : "max-w-[896px]")}>
        {here ? (
          <div className="mb-3 flex min-h-7 items-center justify-between gap-2">
            <Button variant="ghost" size="sm" className="-ml-2 text-muted-foreground" nativeButton={false} render={<Link {...list} />}>
              <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={1.75} data-icon="inline-start" />
              Runners
            </Button>
            {menu}
          </div>
        ) : null}
        {children}
      </div>
    </ShortcutScope>
  );
}

/** What a member sees who follows a link here: the API keeps runners to owners and admins. */
export function ManagersOnly({ children }: { children: ReactNode }) {
  return <Strip icon={Shield01Icon}>{children}</Strip>;
}
