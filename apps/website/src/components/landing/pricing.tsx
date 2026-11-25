import { CheckIcon, GitHubTile } from "@/components/icons";
import { site } from "@/lib/site";
import { column, gutter } from "@/lib/ui";

type Tier = {
  label: string;
  price: string;
  body: string;
  cta: { label: string; href: string; github?: boolean; primary?: boolean } | null;
  features: string[];
  featured?: boolean;
};

const tiers: Tier[] = [
  {
    label: "Community",
    price: "Free",
    body: "The whole workspace, on your own servers.",
    // Drawn as "Self-host on GitHub". Left out while the repository is private.
    cta: site.githubUrl ? { label: "Self-host on GitHub", href: site.githubUrl, github: true } : null,
    features: [
      "Team folders, chats and channels",
      "Any agent, with your access",
      "Approvals, Keep and Rewind",
    ],
  },
  {
    label: "Cloud",
    price: "Early access",
    body: "We run it for you. Join the waitlist.",
    cta: { label: "Join the waitlist", href: site.earlyAccessUrl, primary: true },
    features: [
      "Everything in Community",
      "Hosted, updated and backed up",
      "Desktop and phone apps as they ship",
      "Pricing shared before launch",
    ],
    featured: true,
  },
  {
    label: "Enterprise",
    price: "Custom",
    body: "For larger teams with their own rules.",
    cta: { label: "Talk to us", href: site.contactUrl },
    features: [
      "Everything in Cloud",
      "Self-hosted or private cloud",
      "Enterprise features, commercial license",
      "Help from the people who build it",
    ],
  },
];

/** "Pricing" (L01, L02): three tiers. */
export function Pricing() {
  return (
    <section
      id="pricing"
      aria-labelledby="pricing-title"
      className={`bg-background pt-20 pb-[88px] lg:py-36 ${gutter}`}
    >
      <div className={`${column} flex flex-col gap-7 lg:items-center lg:gap-14`}>
        <div className="flex flex-col gap-3 lg:items-center lg:gap-4 lg:text-center">
          <h2
            id="pricing-title"
            className="text-[36px]/[40px] font-bold tracking-[-0.03em] text-foreground lg:text-[48px]/[52px]"
          >
            Pricing
          </h2>
          <p className="text-[16px]/6 text-muted-foreground lg:text-[18px]/7">
            Free to run yourself. Our cloud is in early access.
          </p>
        </div>
        <ul className="flex w-full flex-col gap-4 lg:flex-row lg:gap-10">
          {tiers.map((tier) => (
            <li
              key={tier.label}
              className={`flex min-w-0 flex-col gap-7 rounded-xl bg-background p-6 lg:flex-1 lg:p-8 ${
                tier.featured
                  ? "border-[1.5px] border-primary shadow-[0_16px_36px_#0e0f121a,0_2px_6px_#0e0f120d] lg:shadow-[0_20px_44px_#0e0f121a,0_2px_6px_#0e0f120d]"
                  : "border border-border"
              }`}
            >
              <div className="flex flex-col gap-2">
                <h3 className="text-[16px]/6 font-semibold text-foreground">{tier.label}</h3>
                <p className="text-[40px]/[44px] font-bold tracking-[-0.03em] text-foreground">{tier.price}</p>
                <p className="text-[16px]/6 text-muted-foreground">{tier.body}</p>
              </div>
              {tier.cta ? (
                <a
                  href={tier.cta.href}
                  className={`btn h-11 gap-2.5 text-[15px]/5 ${tier.cta.primary ? "btn-primary" : "btn-outline"}`}
                >
                  {tier.cta.github ? <GitHubTile /> : null}
                  {tier.cta.label}
                </a>
              ) : null}
              <ul className="flex flex-col gap-3.5 border-t border-border pt-6">
                {tier.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-3 text-[15px]/5 text-foreground">
                    <CheckIcon className="mt-px" color="var(--color-foreground)" />
                    {feature}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
