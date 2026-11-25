import { column, gutter } from "@/lib/ui";

/** "Your tools stay where they live" (L01, L02): the text and the mount diagram. */
export function ToolsStay() {
  return (
    <section
      id="tools"
      aria-labelledby="tools-title"
      className={`bg-background pt-20 pb-[88px] lg:py-36 ${gutter}`}
    >
      <div className={`${column} flex flex-col gap-7 lg:flex-row lg:items-center lg:gap-16`}>
        <div className="flex flex-col gap-3 lg:w-[400px] lg:shrink-0 lg:gap-5">
          <h2
            id="tools-title"
            className="text-[36px]/[40px] font-bold tracking-[-0.03em] text-foreground lg:text-[48px]/[52px]"
          >
            Your tools stay where they live
          </h2>
          <p className="text-[16px]/6 text-muted-foreground lg:text-[18px]/7">
            Connect a database, a repo or a drive and it shows up as a folder. Nothing is copied. A production database
            is read through a runner inside your own network.
          </p>
        </div>
        <div className="flex min-w-0 justify-center lg:flex-1">
          <picture className="contents">
            <source media="(min-width: 768px)" srcSet="/images/tools-mount.webp 2x" width={816} height={440} />
            <img
              src="/images/tools-mount-phone.webp"
              srcSet="/images/tools-mount-phone.webp 2x"
              width={358}
              height={549}
              loading="lazy"
              alt="Three connections, a read-only prod database on Postgres, the northwind/web repository on GitHub and a Sales drive on Google Drive, are mounted, not copied, into the Northwind workspace's file tree, where they appear inside the customer data, development and sales folders."
              className="h-auto max-w-full max-md:w-[358px] md:w-full"
            />
          </picture>
        </div>
      </div>
    </section>
  );
}
