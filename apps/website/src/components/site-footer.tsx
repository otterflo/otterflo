import Link from "next/link";
import { Logo } from "@/components/brand";
import { nav } from "@/lib/site";
import { column, gutter } from "@/lib/ui";

// The founder's footer (2026-11-25): GitHub, License and Trademark are left out while open source
// is undecided, and Terms comes before Privacy.
const links = [
  { label: "Product", href: nav.product },
  { label: "Docs", href: nav.docs },
  { label: "Terms", href: nav.terms },
  { label: "Privacy", href: nav.privacy },
];

export function SiteFooter() {
  return (
    <footer className={`bg-dark-sidebar pt-16 pb-10 md:pt-24 md:pb-14 ${gutter}`}>
      <div className={`${column} flex flex-col gap-7 md:gap-10`}>
        <div className="flex flex-col items-start gap-7 md:flex-row md:items-center md:justify-between">
          <Logo id="footer" tone="dark" />
          <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-3.5 md:gap-x-8">
            {links.map((link) => (
              <Link
                key={link.label}
                href={link.href}
                className="nav-link nav-link-dark text-[15px]/5 font-medium text-dark-foreground"
              >
                {link.label}
              </Link>
            ))}
          </nav>
        </div>
        <div className="border-t border-dark-border pt-5 md:pt-6">
          <p className="text-[14px]/5 text-dark-muted-foreground">© 2026 Otterflo</p>
        </div>
      </div>
    </footer>
  );
}
