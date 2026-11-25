import Link from "next/link";
import { HeadsetIcon, ShieldIcon } from "@/components/icons";
import { Toc } from "@/components/legal/toc";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import type { ContactLine, LegalDoc } from "@/lib/legal";
import { nav } from "@/lib/site";
import { column, gutter } from "@/lib/ui";

const grid = "lg:grid lg:grid-cols-[220px_minmax(0,680px)] lg:gap-x-20";

/** The Terms of Service / Privacy Policy switch above the title. */
function LegalSwitch({ current }: { current: "terms" | "privacy" }) {
  const items = [
    { slug: "terms", label: "Terms of Service", href: nav.terms },
    { slug: "privacy", label: "Privacy Policy", href: nav.privacy },
  ] as const;
  return (
    <nav
      aria-label="Legal"
      className="flex items-center gap-0.5 rounded-lg border border-border bg-white/70 p-[3px] md:self-start"
    >
      {items.map((item) => {
        const selected = item.slug === current;
        return (
          <Link
            key={item.slug}
            href={item.href}
            aria-current={selected ? "page" : undefined}
            className={`flex h-[34px] grow basis-0 items-center justify-center rounded-[7px] px-3 text-[14px]/5 font-medium whitespace-nowrap transition-colors md:h-[30px] md:grow-0 md:basis-auto ${
              selected
                ? "bg-foreground text-white"
                : "text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** The contact card that closes the Terms and the Privacy Policy (board L03). */
function ContactCard({ lines }: { lines: ContactLine[] }) {
  return (
    <div className="flex flex-col overflow-clip rounded-xl border border-border bg-sidebar">
      {lines.map((line) => {
        const privacy = line.email.startsWith("privacy@");
        return (
          <div key={line.email} className="flex items-center gap-3.5 border-b border-border px-[18px] py-4">
            <span
              className={`flex size-9 shrink-0 items-center justify-center rounded-[9px] ${privacy ? "bg-tint" : "bg-muted"}`}
              aria-hidden="true"
            >
              {privacy ? (
                <ShieldIcon color="var(--color-primary)" />
              ) : (
                <HeadsetIcon color="var(--color-foreground)" />
              )}
            </span>
            <span className="flex min-w-0 flex-col">
              <a href={`mailto:${line.email}`} className="nav-link self-start text-[16px]/6 font-semibold text-primary">
                {line.email}
              </a>
              <span className="text-[14px]/5 text-muted-foreground">{line.label}</span>
            </span>
          </div>
        );
      })}
      <p className="px-[18px] py-3 text-[14px]/5 text-muted-foreground">Otterflo is operated by Program Alpha, Inc.</p>
    </div>
  );
}

/**
 * A page of legal text (boards L03 and L03b): the title band with its wash, "On this page", and the
 * Markdown from content/legal. Terms and Privacy show the switch between them; /bot doesn't.
 */
export function LegalPage({ doc, related }: { doc: LegalDoc; related: { href: string; label: string } | null }) {
  const switchTo = doc.slug === "terms" || doc.slug === "privacy" ? doc.slug : null;
  return (
    <>
      <SiteHeader />
      <main>
        <section className={`relative pt-6 pb-8 md:pt-14 md:pb-14 ${gutter}`}>
          <div className="wash -top-16 opacity-60 md:-top-[72px]" />
          <div className="grain -top-16 opacity-[0.26] md:-top-[72px]" />
          <div className={`${column} relative ${grid}`}>
            <div className="mx-auto flex w-full max-w-[680px] flex-col gap-4 md:gap-5 lg:col-start-2 lg:mx-0">
              {switchTo ? <LegalSwitch current={switchTo} /> : null}
              <div className="flex flex-col gap-2 pt-2 md:gap-3 md:pt-0">
                <h1 className="text-[38px]/[42px] font-bold tracking-[-0.035em] text-foreground md:text-[56px]/[60px]">
                  {doc.title}
                </h1>
                {doc.updated ? (
                  <p className="text-[14px]/5 text-muted-foreground md:text-[15px]/[22px]">{doc.updated}</p>
                ) : null}
              </div>
              {doc.leadHtml ? (
                <div
                  className="text-[17px]/[26px] tracking-[-0.01em] text-foreground md:text-[20px]/[30px]"
                  dangerouslySetInnerHTML={{ __html: doc.leadHtml }}
                />
              ) : null}
            </div>
          </div>
        </section>

        <div className={`pb-[72px] lg:pt-4 lg:pb-[120px] ${gutter}`}>
          <div className={`${column} ${grid}`}>
            <div className="mx-auto w-full max-w-[680px] pb-8 lg:mx-0 lg:max-w-none lg:pb-0">
              <Toc items={doc.toc} related={related} />
            </div>
            <article className="mx-auto w-full max-w-[680px] lg:mx-0">
              <div className="legal-prose" dangerouslySetInnerHTML={{ __html: doc.bodyHtml }} />
              {doc.contact ? (
                <section aria-labelledby="contact" className="mt-10 flex flex-col gap-4 md:mt-12">
                  <h2
                    id="contact"
                    className="text-[22px]/7 font-semibold tracking-[-0.015em] text-foreground md:text-[24px]/8"
                  >
                    Contact
                  </h2>
                  <ContactCard lines={doc.contact} />
                </section>
              ) : null}
            </article>
          </div>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
