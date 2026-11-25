import { MinusIcon, PlusIcon } from "@/components/icons";
import { site } from "@/lib/site";
import { column, gutter } from "@/lib/ui";

/**
 * The boards draw the first answer only. The other four answers reuse sentences from elsewhere on
 * this page, word for word, until the founder writes them.
 */
const questions = [
  {
    q: "Which agents can I use?",
    a: "Claude Code, Codex and ChatGPT connect through MCP, and so can agents you build. Each one works with the access of the person who asked, so it sees what they can see and nothing else.",
  },
  {
    q: "Does Otterflo copy our data?",
    a: "Nothing is copied. Connect a database, a repo or a drive and it shows up as a folder. A production database is read through a runner inside your own network.",
  },
  {
    q: "What if an agent gets something wrong?",
    a: "What an agent changed stays marked until someone keeps it. Rewind puts it back.",
  },
  {
    q: "Can we host it ourselves?",
    a: "The whole workspace, on your own servers.",
  },
  {
    q: "When can my team start?",
    a: "Free to run yourself. Our cloud is in early access. Join the waitlist.",
  },
];

/** "Questions" (L01, L02). Each question opens and closes; one is open at a time. */
export function Faq() {
  return (
    <section id="faq" aria-labelledby="faq-title" className={`bg-muted pt-20 pb-[88px] lg:py-36 ${gutter}`}>
      <div className={`${column} flex flex-col gap-6 lg:flex-row lg:gap-16`}>
        <div className="flex flex-col gap-3 lg:w-[400px] lg:shrink-0 lg:gap-4">
          <h2
            id="faq-title"
            className="text-[36px]/[40px] font-bold tracking-[-0.03em] text-foreground lg:text-[48px]/[52px]"
          >
            Questions
          </h2>
          {/* Drawn as "Something else? Ask us on GitHub." Left out while the repository is private. */}
          {site.githubUrl ? (
            <p className="text-[16px]/6 text-muted-foreground lg:text-[18px]/7">
              Something else?{" "}
              <a href={site.githubUrl} className="nav-link font-medium text-primary">
                Ask us on GitHub
              </a>
              .
            </p>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-col rounded-xl border border-border bg-background px-[18px] py-0.5 lg:flex-1 lg:px-7 lg:py-1">
          {questions.map((item, index) => (
            <details
              key={item.q}
              name="faq"
              open={index === 0}
              className="faq-item border-b border-border last:border-b-0"
            >
              <summary className="flex cursor-pointer items-center justify-between gap-4 py-5 lg:gap-6 lg:py-6">
                <h3 className="faq-question text-[17px]/6 font-medium text-foreground transition-colors lg:text-[20px]/7 lg:tracking-[-0.02em]">
                  {item.q}
                </h3>
                <PlusIcon className="faq-plus" color="var(--color-foreground)" />
                <MinusIcon className="faq-minus" color="var(--color-foreground)" />
              </summary>
              <p className="-mt-2.5 pb-[22px] text-[15px]/6 text-muted-foreground lg:-mt-3 lg:max-w-[640px] lg:pb-7 lg:text-[16px]/[26px]">
                {item.a}
              </p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
