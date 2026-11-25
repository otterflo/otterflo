import { site } from "@/lib/site";
import { column, gutter } from "@/lib/ui";

/**
 * The hero (L01, L02). Its wash and grain reach up behind the header, so header and hero share one
 * top band as drawn.
 */
export function Hero() {
  return (
    <section className={`relative pt-10 pb-10 md:pt-16 md:pb-16 lg:pt-[88px] lg:pb-[72px] ${gutter}`}>
      <div className="wash -top-16 md:-top-[72px]" />
      <div className="grain -top-16 opacity-[0.26] md:-top-[72px]" />
      <div className={`${column} relative flex flex-col gap-5 lg:gap-7`}>
        <p className="flex h-7 items-center gap-2 self-start rounded-md bg-tint pr-3 pl-2.5 text-[14px]/5 font-medium text-primary">
          <span className="size-1.5 shrink-0 rounded-[3px] bg-primary" aria-hidden="true" />
          Now in early access
        </p>
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between lg:gap-10">
          <h1 className="text-[48px]/[50px] font-bold tracking-[-0.03em] text-foreground md:text-[72px]/[72px] md:tracking-[-0.04em] lg:text-[88px]/[88px]">
            Files, tools
            <br />
            and agents,
            <br />
            in one place.
          </h1>
          <div className="flex flex-col gap-7 md:max-w-[440px] lg:w-[440px] lg:shrink-0 lg:gap-8 lg:pb-1.5">
            <p className="text-[17px]/[26px] text-muted-foreground lg:text-[20px]/[30px] lg:tracking-[-0.02em]">
              A shared workspace for your team and every agent. Agents work with your access, and every change can be
              undone.
            </p>
            {/* The drawn "Self-host on GitHub" button is left out while the repository is private. */}
            <div className="flex flex-col gap-2.5 sm:flex-row sm:gap-3">
              <a
                href={site.earlyAccessUrl}
                className="btn btn-primary h-12 w-full text-[16px]/5 sm:h-11 sm:w-auto sm:px-[18px] sm:text-[15px]/5"
              >
                Get early access
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
