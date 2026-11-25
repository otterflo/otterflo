import { OtterMark } from "@/components/brand";
import { site } from "@/lib/site";
import { column, gutter } from "@/lib/ui";

/** The closing poster (L01, L02): the brand line on the blend, over the dark ground of the footer. */
export function ClosingPoster() {
  return (
    <section aria-label="Get early access" className={`bg-dark-sidebar pt-[72px] lg:pt-[120px] ${gutter}`}>
      <div
        className={`${column} blend relative flex h-[500px] flex-col justify-between overflow-clip rounded-2xl p-7 md:h-[600px] md:rounded-[20px] md:p-12 lg:h-[680px] lg:p-16`}
      >
        <div className="grain opacity-30" />
        <p className="relative font-display text-[72px]/[68px] font-extrabold tracking-[-0.04em] text-white md:text-[112px]/[104px] lg:text-[144px]/[132px]">
          Ask it.
          <br />
          Check it.
          <br />
          Keep it.
        </p>
        <div className="relative flex flex-col items-start gap-6 md:flex-row md:items-end md:justify-between">
          <OtterMark id="poster" className="h-12 w-20 shrink-0 lg:h-[72px] lg:w-[120px]" />
          <a
            href={site.earlyAccessUrl}
            className="btn btn-primary h-12 w-full text-[16px]/5 md:h-[52px] md:w-auto md:rounded-xl md:px-[22px]"
          >
            Get early access
          </a>
        </div>
      </div>
    </section>
  );
}
