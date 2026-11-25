import { Agents } from "@/components/landing/agents";
import { ClosingPoster } from "@/components/landing/closing-poster";
import { Everywhere } from "@/components/landing/everywhere";
import { Faq } from "@/components/landing/faq";
import { Hero } from "@/components/landing/hero";
import { HowItWorks } from "@/components/landing/how-it-works";
import { OpenSource } from "@/components/landing/open-source";
import { Pricing } from "@/components/landing/pricing";
import { ProductVisual } from "@/components/landing/product-visual";
import { SafeByDesign } from "@/components/landing/safe-by-design";
import { ToolsStay } from "@/components/landing/tools-stay";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { SHOW_OPEN_SOURCE } from "@/lib/site";

/** The landing page: boards L01 (1440) and L02 (390) in the Paper file "Otterflo — Design". */
export default function HomePage() {
  return (
    <>
      <SiteHeader />
      <main>
        <Hero />
        <ProductVisual />
        <HowItWorks />
        <Agents />
        <SafeByDesign />
        <ToolsStay />
        <Everywhere />
        {SHOW_OPEN_SOURCE ? <OpenSource /> : null}
        <Pricing />
        <Faq />
        <ClosingPoster />
      </main>
      <SiteFooter />
    </>
  );
}
