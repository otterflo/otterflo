import { CopyButton } from "@/components/copy-button";
import { GitHubTile } from "@/components/icons";
import { site } from "@/lib/site";
import { column, gutter } from "@/lib/ui";

/**
 * "Open source, and yours to run" (L01, L02). Hidden while open source is undecided: the page
 * renders it only when SHOW_OPEN_SOURCE is true. Its GitHub button and repository card also need
 * `site.githubUrl`. "Self-hosting guide" has no page yet, so it isn't a link.
 */
export function OpenSource() {
  const repoTags = ["Rust", "TypeScript", "Docker"];
  return (
    <section
      id="open-source"
      aria-labelledby="open-source-title"
      className={`bg-dark-background py-[72px] lg:py-[120px] ${gutter}`}
    >
      <div className={`${column} flex flex-col gap-7 lg:flex-row lg:items-center lg:justify-between lg:gap-10`}>
        <div className="flex flex-col gap-3 lg:w-[520px] lg:shrink-0 lg:gap-5">
          <h2
            id="open-source-title"
            className="text-[36px]/[40px] font-bold tracking-[-0.03em] text-dark-foreground lg:text-[48px]/[52px]"
          >
            Open source,
            <br className="hidden lg:block" /> and yours to run
          </h2>
          <p className="text-[16px]/6 text-dark-muted-foreground lg:text-[18px]/7">
            Otterflo is AGPL-licensed. Run the whole workspace on your own servers with one Docker command, or wait for
            our cloud.
          </p>
          <div className="hidden items-center gap-3 pt-3 lg:flex">
            {site.githubUrl ? (
              <a href={site.githubUrl} className="btn btn-dark-primary h-11 gap-2.5 pr-[18px] pl-3 text-[15px]/5">
                <GitHubTile />
                Star on GitHub
              </a>
            ) : null}
            <span className="btn btn-dark-outline h-11 px-[18px] text-[15px]/5">Self-hosting guide</span>
          </div>
        </div>

        <div className="flex flex-col gap-3 lg:w-[620px] lg:shrink lg:gap-4">
          <div className="flex flex-col overflow-clip rounded-xl border border-dark-border bg-dark-card">
            <div className="flex h-10 shrink-0 items-center gap-1.5 border-b border-dark-border pl-4" aria-hidden="true">
              <span className="size-2.5 rounded-[5px] bg-dark-accent" />
              <span className="size-2.5 rounded-[5px] bg-dark-accent" />
              <span className="size-2.5 rounded-[5px] bg-dark-accent" />
            </div>
            <div className="flex flex-col gap-1.5 pt-[22px] pr-4 pb-6 pl-5 font-mono text-[16px]/[26px] lg:px-7 lg:pt-7 lg:pb-8">
              <div className="flex items-center gap-3">
                <span className="text-dark-muted-foreground select-none" aria-hidden="true">
                  $
                </span>
                <code className="grow text-dark-foreground">docker compose up</code>
                <CopyButton text="docker compose up" label="Copy command" tone="dark" className="size-8 rounded-lg" />
              </div>
              <p className="text-dark-success">✔ Otterflo is running</p>
            </div>
          </div>
          {site.githubUrl ? (
            <a
              href={site.githubUrl}
              className="flex flex-col gap-3.5 rounded-xl border border-dark-border bg-dark-card p-5 hover:border-dark-input lg:px-7 lg:py-6"
            >
              <span className="flex items-center gap-3">
                <GitHubTile size={32} glyph={18} className="rounded-md border border-dark-border" />
                <span className="text-[16px]/6 font-semibold text-dark-foreground">otterflo / otterflo</span>
              </span>
              <span className="text-[15px]/[22px] text-dark-muted-foreground">
                One shared workspace for a team and its AI agents.
              </span>
              <span className="flex flex-wrap gap-2">
                <span className="flex h-6 items-center rounded-sm border border-dark-input px-2 text-[12px]/4 font-medium text-dark-foreground">
                  AGPL-3.0
                </span>
                {repoTags.map((tag) => (
                  <span
                    key={tag}
                    className="flex h-6 items-center rounded-sm border border-dark-border px-2 text-[12px]/4 font-medium text-dark-muted-foreground"
                  >
                    {tag}
                  </span>
                ))}
              </span>
            </a>
          ) : null}
        </div>

        <div className="flex flex-col gap-2.5 lg:hidden">
          {site.githubUrl ? (
            <a href={site.githubUrl} className="btn btn-dark-primary h-12 gap-2.5 text-[16px]/5">
              <GitHubTile />
              Star on GitHub
            </a>
          ) : null}
          <span className="btn btn-dark-outline h-12 text-[16px]/5">Self-hosting guide</span>
        </div>
      </div>
    </section>
  );
}
