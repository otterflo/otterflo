import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { column, gutter } from "@/lib/ui";

export const metadata: Metadata = {
  title: "Page not found | Otterflo",
  robots: { index: false },
};

/** 404: the landing's header and footer around a short note. No board draws it. */
export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main>
        <section className={`relative pt-16 pb-24 md:pt-24 md:pb-36 ${gutter}`}>
          <div className="wash -top-16 md:-top-[72px]" />
          <div className="grain -top-16 opacity-[0.26] md:-top-[72px]" />
          <div className={`${column} relative flex flex-col items-start gap-5`}>
            <p className="flex h-7 items-center gap-2 rounded-md bg-tint pr-3 pl-2.5 text-[14px]/5 font-medium text-primary">
              <span className="size-1.5 shrink-0 rounded-[3px] bg-primary" aria-hidden="true" />
              404
            </p>
            <h1 className="text-[48px]/[50px] font-bold tracking-[-0.03em] text-foreground md:text-[72px]/[72px] md:tracking-[-0.04em]">
              Page not found
            </h1>
            <p className="max-w-[440px] text-[17px]/[26px] text-muted-foreground md:text-[20px]/[30px] md:tracking-[-0.02em]">
              This page doesn&rsquo;t exist, or it has moved.
            </p>
            <Link href="/" className="btn btn-primary mt-2 h-11 px-[18px] text-[15px]/5">
              Back to the home page
            </Link>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
