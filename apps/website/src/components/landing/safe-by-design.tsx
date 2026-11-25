import { column, gutter } from "@/lib/ui";

type Picture = {
  /** The 1440 board's picture, from 520px up. */
  wide: { src: string; width: number; height: number };
  /** The phone board's picture, full width of the card. */
  phone: { src: string; width: number; height: number };
  alt: string;
};

function CardPicture({ picture, className }: { picture: Picture; className?: string }) {
  return (
    <picture className="block min-w-0 max-sm:w-full">
      <source
        media="(min-width: 520px)"
        srcSet={`${picture.wide.src} 2x`}
        width={picture.wide.width}
        height={picture.wide.height}
      />
      <img
        src={picture.phone.src}
        srcSet={`${picture.phone.src} 2x`}
        width={picture.phone.width}
        height={picture.phone.height}
        alt={picture.alt}
        loading="lazy"
        className={`h-auto max-w-full max-sm:w-full ${className ?? ""}`}
      />
    </picture>
  );
}

const approvals: Picture = {
  wide: { src: "/images/safe-approvals.webp", width: 400, height: 254 },
  phone: { src: "/images/safe-approvals-phone.webp", width: 308, height: 272 },
  alt: "Claude Code, working for Priya, has drafted 3 check-in emails and is waiting for Priya before it sends them. An approval card asks: Send 3 check-in emails? From Priya's Gmail, where sending is set to Ask, with a link to read the drafts and Deny, Always allow and Allow once buttons.",
};

const access: Picture = {
  wide: { src: "/images/safe-access.webp", width: 360, height: 166 },
  phone: { src: "/images/safe-access-phone.webp", width: 308, height: 166 },
  alt: "What Claude Code, working for Priya, can open: customer data, can edit; prod database, read-only; finance, no access.",
};

const masked: Picture = {
  wide: { src: "/images/safe-masked.webp", width: 380, height: 184 },
  phone: { src: "/images/safe-masked-phone.webp", width: 308, height: 184 },
  alt: "Rows from the customers table of the prod database, marked Masked: the account names show, while email addresses and card numbers are masked except for a few characters.",
};

const history: Picture = {
  wide: { src: "/images/safe-history.webp", width: 400, height: 178 },
  phone: { src: "/images/safe-history-phone.webp", width: 308, height: 178 },
  alt: "The history of customer tracking.xlsx: Claude Code for Priya changed 5 cells now, Priya changed the renewal dates, with a Rewind button, Codex for Dana changed 3 rows on Friday, and Sam created the sheet on Monday.",
};

function CardText({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex flex-col gap-1.5 lg:gap-2">
      <h3 className="text-[20px]/[26px] font-semibold tracking-[-0.02em] text-foreground lg:text-[22px]/[28px]">
        {title}
      </h3>
      <p className="text-[16px]/6 text-muted-foreground">{body}</p>
    </div>
  );
}

const card = "flex min-w-0 flex-col gap-6 overflow-clip rounded-xl border border-border bg-background p-6 lg:h-[360px] lg:p-8";

/** "Safe by design" (L01 bento, L02 stacked cards). */
export function SafeByDesign() {
  return (
    <section
      id="safety"
      aria-labelledby="safety-title"
      className={`bg-muted pt-20 pb-[88px] lg:py-36 ${gutter}`}
    >
      <div className={`${column} flex flex-col gap-7 lg:gap-14`}>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between lg:gap-10">
          <h2
            id="safety-title"
            className="text-[36px]/[40px] font-bold tracking-[-0.03em] text-foreground lg:text-[48px]/[52px]"
          >
            Safe by design
          </h2>
          <p className="text-[16px]/6 text-muted-foreground lg:w-[440px] lg:shrink-0 lg:text-[18px]/7">
            Agents never get more than the person who asked, and anything risky waits for a yes.
          </p>
        </div>

        <div className="flex flex-col gap-4 lg:gap-8">
          <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,752fr)_minmax(0,496fr)] lg:gap-8">
            <article className={`${card} lg:flex-row lg:justify-between lg:gap-8`}>
              <div className="lg:w-[200px] lg:shrink-0 xl:w-[248px]">
                <CardText
                  title="Asks before it acts"
                  body="Choose what agents may do on their own. Everything else waits for someone to say yes."
                />
              </div>
              <div className="flex min-w-0 justify-center lg:flex-1 lg:items-end lg:justify-end">
                <CardPicture picture={approvals} />
              </div>
            </article>
            <article className={`${card} lg:justify-between lg:gap-0`}>
              <CardText
                title="Your access, nothing more"
                body="An agent can open what the person who asked can open. No shared passwords."
              />
              <div className="flex min-w-0 justify-center lg:flex-1 lg:items-end lg:pt-6">
                <CardPicture picture={access} />
              </div>
            </article>
          </div>
          <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,496fr)_minmax(0,752fr)] lg:gap-8">
            <article className={`${card} lg:justify-between lg:gap-0`}>
              <CardText
                title="Private data stays masked"
                body="Emails, card numbers and other private fields reach agents masked."
              />
              <div className="flex min-w-0 justify-center lg:flex-1 lg:items-end lg:pt-6">
                <CardPicture picture={masked} />
              </div>
            </article>
            <article className={`${card} lg:flex-row lg:gap-8`}>
              <div className="lg:w-[200px] lg:shrink-0 xl:w-[248px]">
                <CardText title="A name on every change" body="Who changed what, and for whom. Rewind any of it." />
              </div>
              <div className="flex min-w-0 justify-center lg:flex-1 lg:items-end lg:justify-end">
                <CardPicture picture={history} />
              </div>
            </article>
          </div>
        </div>
      </div>
    </section>
  );
}
