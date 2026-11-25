import Link from "next/link";
import { Logo } from "@/components/brand";
import { MobileMenu } from "@/components/mobile-menu";
import { nav, site } from "@/lib/site";

const links = [
  { label: "Product", href: nav.product },
  { label: "Docs", href: nav.docs },
  { label: "Pricing", href: nav.pricing },
];

/**
 * The header from boards L01 and L02. It sits inside each page's top band, over the wash. The
 * drawn GitHub button is left out while the repository is private.
 */
export function SiteHeader() {
  return (
    <header className="relative z-20">
      {/* Phone (L02): logo, Sign in and the menu. */}
      <div className="flex h-16 items-center justify-between pr-3 pl-4 md:hidden">
        <Logo id="header-phone" />
        <div className="flex items-center gap-1">
          <a href={site.signInUrl} className="btn btn-outline h-9 px-3 text-[14px]/5">
            Sign in
          </a>
          <MobileMenu links={links} signUpUrl={site.signUpUrl} />
        </div>
      </div>

      {/* 1440 board (L01). */}
      <div className="hidden h-[72px] items-center justify-between px-8 md:flex lg:px-10 xl:px-20">
        <div className="flex items-center gap-12">
          <Logo id="header" />
          <nav aria-label="Main" className="flex items-center gap-8">
            {links.map((link) => (
              <Link key={link.label} href={link.href} className="nav-link text-[15px]/5 font-medium text-foreground">
                {link.label}
              </Link>
            ))}
          </nav>
        </div>
        <div className="flex items-center gap-2">
          <a href={site.signInUrl} className="btn btn-ghost h-9 px-2.5 text-[14px]/5">
            Sign in
          </a>
          <a href={site.signUpUrl} className="btn btn-primary h-9 px-2.5 text-[14px]/5">
            Get early access
          </a>
        </div>
      </div>
    </header>
  );
}
