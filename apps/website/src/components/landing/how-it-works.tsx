import { column, gutter } from "@/lib/ui";

const steps = [
  {
    title: "Bring your files and tools",
    body: "Give each team a folder. Databases, repos and drives you connect show up inside it.",
    cardHeight: "h-[270px]",
    visual: (
      <img
        src="/images/step-explorer.webp"
        width={280}
        height={218}
        loading="lazy"
        alt="A file tree with team folders: customer data holds a read-only prod database and churn notes.md, development holds the northwind/web repository, and sales holds a synced sales deck."
        className="h-auto max-w-full rounded-xl shadow-[0_12px_32px_#0e0f1214,0_0_0_1px_#0e0f1214]"
      />
    ),
  },
  {
    title: "Ask any agent",
    body: "Claude Code, Codex, ChatGPT or your own. Each one works with your access.",
    cardHeight: "h-[270px]",
    visual: (
      <div className="flex w-[288px] max-w-full flex-col items-end gap-3.5">
        <img
          src="/images/step-ask-bubble.webp"
          width={227}
          height={42}
          loading="lazy"
          alt="A message: Which accounts might churn?"
          className="h-auto max-w-full"
        />
        <img
          src="/images/step-ask-picker.webp"
          width={260}
          height={169}
          loading="lazy"
          alt="An agent picker headed Works with your access, with Claude Code selected, then Codex and Renewal helper, Northwind's own agent, and Manage agents."
          className="h-auto max-w-full self-start rounded-[10px] shadow-[0_8px_24px_#0e0f1214,0_1px_2px_#0e0f120f]"
        />
      </div>
    ),
  },
  {
    title: "Keep it or rewind it",
    body: "What an agent changed stays marked until someone keeps it. Rewind puts it back.",
    cardHeight: "h-[300px]",
    visual: (
      <div className="flex w-[320px] max-w-full flex-col items-center gap-3.5">
        <img
          src="/images/step-keep-doc.webp"
          width={320}
          height={206}
          loading="lazy"
          alt="An email draft to Alex in which the agent's new sentence about fewer seats and the renewal on Feb 14 is highlighted."
          className="h-auto max-w-full"
        />
        <img
          src="/images/step-keep-bar.webp"
          width={292}
          height={32}
          loading="lazy"
          alt="A bar reading 1 change, with Rewind and Keep buttons."
          className="h-auto max-w-full rounded-[10px] shadow-[0_8px_24px_#0e0f121a,0_0_0_1px_#0e0f1214]"
        />
      </div>
    ),
  },
];

/** "How it works" (L01, L02): three steps, each a card with an app picture and a numbered caption. */
export function HowItWorks() {
  return (
    <section
      id="how-it-works"
      aria-labelledby="how-it-works-title"
      className={`bg-lavender pt-[72px] pb-[88px] lg:pt-32 lg:pb-36 ${gutter}`}
    >
      <div className={`${column} flex flex-col gap-8 lg:gap-14`}>
        <h2
          id="how-it-works-title"
          className="text-[36px]/[40px] font-bold tracking-[-0.03em] text-foreground lg:text-[48px]/[52px]"
        >
          How it works
        </h2>
        <ol className="flex flex-col gap-11 lg:flex-row lg:gap-16">
          {steps.map((step, index) => (
            <li key={step.title} className="flex min-w-0 flex-col gap-5 lg:flex-1 lg:gap-7">
              <div
                className={`flex items-center justify-center overflow-clip rounded-xl border border-border bg-background px-4 ${step.cardHeight} lg:h-[296px]`}
              >
                {step.visual}
              </div>
              <div className="flex flex-col gap-2 lg:gap-2.5">
                <h3 className="flex items-center gap-3">
                  <span className="flex size-[26px] shrink-0 items-center justify-center rounded-md bg-primary text-[14px]/5 font-semibold text-primary-foreground">
                    {index + 1}
                  </span>
                  <span className="text-[20px]/[26px] font-semibold tracking-[-0.02em] text-foreground lg:text-[22px]/[28px]">
                    {step.title}
                  </span>
                </h3>
                <p className="text-[16px]/6 text-muted-foreground lg:pl-[38px]">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
