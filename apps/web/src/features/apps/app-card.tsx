import { Link } from "@tanstack/react-router";
import { useId, type ReactNode } from "react";
import { buttonVariants } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Switch } from "@otterflo/ui/components/switch";
import { cn } from "@otterflo/ui/lib/utils";
import type { Target } from "@/lib/links";
import type { APPS } from "./apps";

/** The switch "In your menu". Null where there is nothing to switch (`useMenuApps`). */
export type InMenu = { on: boolean; onChange: (on: boolean) => void } | null;

export interface AppCardProps {
  app: Pick<(typeof APPS)[keyof typeof APPS], "label" | "icon">;
  /** What is in it now, in a few words: "11 due this week". Left out while it isn't known, and for nothing. */
  line?: string | null;
  inMenu: InMenu;
  /** Where Open and the picture lead: the page that shows what the line counts. */
  target: Target;
  /** What is in it now, small. It is only seen: all of it is one link to the app. */
  picture?: ReactNode;
  /** In the picture's place: a line that there is nothing in it yet (`Quiet`), or that it can't be read. */
  instead?: ReactNode;
}

/**
 * An app on the page Apps: its name, what is in it, the switch that keeps it in the person's left menu,
 * and a small picture of their own work. Where the page is narrow the name stands over the picture, and
 * where it is narrower still the switch and Open have a line of their own.
 */
export function AppCard({ app, line, inMenu, target, picture, instead }: AppCardProps) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex min-w-0 overflow-hidden rounded-[16px] border border-line-raised bg-card @max-[880px]/page:flex-col">
      <div className="flex w-[232px] shrink-0 flex-col justify-between gap-x-6 gap-y-5 border-r border-border p-5 @max-[880px]/page:w-full @max-[880px]/page:flex-row @max-[880px]/page:flex-wrap @max-[880px]/page:items-center @max-[880px]/page:border-r-0 @max-[880px]/page:border-b">
        <div className="flex min-w-0 flex-col items-start gap-3 @max-[880px]/page:flex-row @max-[880px]/page:items-center">
          {/* Alone at the top of its card it is drawn as large for its size as in a row. */}
          <ColorIcon name={app.icon} size={40} crop={19.6} />
          <div className="min-w-0">
            <h2 id={id} className="text-[18px] leading-6 font-semibold text-foreground">
              {app.label}
            </h2>
            {/* Its room is there before it is. */}
            <p className="min-h-lh text-xs text-muted-foreground">{line}</p>
          </div>
        </div>
        <div className="flex flex-col gap-3.5 @max-[880px]/page:flex-row @max-[880px]/page:items-center @max-[880px]/page:gap-5 @max-[560px]/page:w-full @max-[560px]/page:justify-between">
          {inMenu ? (
            <label className="flex cursor-default items-center justify-between gap-3 text-sm text-foreground">
              <span id={`${id}-menu`}>In your menu</span>
              <Switch aria-labelledby={`${id} ${id}-menu`} checked={inMenu.on} onCheckedChange={(on) => inMenu.onChange(on)} />
            </label>
          ) : null}
          <Link {...target} aria-label={`Open ${app.label}`} className={cn(buttonVariants({ variant: "outline", size: "page" }), "@max-[880px]/page:ml-auto")}>
            Open
          </Link>
        </div>
      </div>
      {instead ? (
        <div className="flex min-h-[234px] min-w-0 flex-1 items-center justify-center bg-canvas px-5 py-[19px]">{instead}</div>
      ) : (
        <Link
          {...target}
          aria-label={`Open ${app.label}`}
          className="flex min-w-0 flex-1 bg-canvas px-5 py-[19px] -outline-offset-2 outline-none hover:bg-[color-mix(in_oklab,var(--canvas),var(--foreground)_4%)] focus-visible:bg-[color-mix(in_oklab,var(--canvas),var(--foreground)_4%)]"
        >
          <div aria-hidden inert className="flex h-[196px] min-w-0 flex-1">
            {picture}
          </div>
        </Link>
      )}
    </section>
  );
}

/** One quiet line where the picture would be: there is nothing in the app yet. */
export const Quiet = ({ children }: { children: string }) => <p className="text-center text-sm text-balance text-muted-foreground">{children}</p>;

/** The picture on its way: soft boxes in its place, a moment after the page is there, so what comes at once shows nothing before it. */
export function PictureWaits() {
  return (
    <div className="flex min-w-0 flex-1 gap-3 opacity-100 transition-opacity delay-300 duration-200 motion-reduce:duration-0 starting:opacity-0">
      {[0, 1, 2].map((box) => (
        <Skeleton key={box} className="flex-1 rounded-[9px] bg-card" />
      ))}
    </div>
  );
}
