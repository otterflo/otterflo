import { column, gutter } from "@/lib/ui";

/**
 * The workbench window on the blend plate (L01 "Product visual", L02 "Product visual"). The two
 * windows are pictures exported from the boards; phones get the chat-only window drawn for L02.
 */
export function ProductVisual() {
  return (
    <section
      id="product"
      aria-label="The Otterflo workbench"
      className={`bg-[linear-gradient(180deg,#ffffff_50%,var(--color-lavender)_50%)] ${gutter}`}
    >
      <div
        className={`${column} blend relative flex items-center justify-center overflow-clip rounded-2xl px-4 py-6 md:aspect-[1280/760] md:rounded-[20px] md:p-0`}
      >
        <div className="grain opacity-30" />
        <picture className="relative contents">
          <source media="(min-width: 768px)" srcSet="/images/product-window.webp" width={1168} height={648} />
          <img
            src="/images/product-window-phone.webp"
            width={326}
            height={500}
            alt="The Otterflo workbench for the Northwind workspace. The file tree shows team folders for marketing, sales, customer data, development and customer success. In the chat, Priya asks which accounts are likely to churn this month, and Claude Code, working for her, has queried the prod database read-only and is filling the Health column of customer tracking.xlsx, shown open beside it with five changes to keep or rewind."
            fetchPriority="high"
            className="relative h-auto w-full max-w-[326px] rounded-xl shadow-[0_24px_56px_#0e0f1247,0_0_0_1px_#0e0f121a] md:w-[91.25%] md:max-w-none md:shadow-[0_32px_80px_#0e0f1247,0_0_0_1px_#0e0f121a]"
          />
        </picture>
      </div>
    </section>
  );
}
