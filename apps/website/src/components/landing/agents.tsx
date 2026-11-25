import { AppIcon } from "@/components/brand";
import { CopyButton } from "@/components/copy-button";
import { WandIcon } from "@/components/icons";
import { column, gutter } from "@/lib/ui";

const COMMAND = "claude mcp add --transport http otterflo https://otterflo.com/mcp";

const agents = [
  { name: "Claude Code", src: "/agents/claude-code.svg" },
  { name: "Codex", src: "/agents/codex.svg" },
  { name: "ChatGPT", src: "/agents/chatgpt.svg" },
];

const tile = "size-[52px] shrink-0 md:size-16";

/** "Works with your agents" (L01, L02): agent tiles fanning into the workspace, and the MCP command. */
export function Agents() {
  return (
    <section
      id="agents"
      aria-labelledby="agents-title"
      className={`bg-peach pt-20 pb-[88px] lg:py-36 ${gutter}`}
    >
      <div className={`${column} flex flex-col items-center gap-9 md:gap-14`}>
        <div className="flex max-w-[640px] flex-col items-center gap-3 text-center md:gap-4">
          <h2
            id="agents-title"
            className="text-[36px]/[40px] font-bold tracking-[-0.03em] text-foreground lg:text-[48px]/[52px]"
          >
            Works with your agents
          </h2>
          <p className="text-[16px]/6 text-muted-foreground md:max-w-[560px] md:text-[18px]/7">
            Use the agents your team already knows, or one you built. Each works with the access of the person who
            asked.
          </p>
        </div>

        <div className="flex w-full flex-col items-center gap-2 md:gap-3">
          <ul className="grid w-full max-w-[356px] grid-cols-4 gap-3 md:flex md:w-auto md:max-w-none md:gap-[72px]">
            {agents.map((agent) => (
              <li key={agent.name} className="flex min-w-0 flex-col items-center gap-2.5 md:w-28 md:shrink-0 md:gap-3.5">
                <img src={agent.src} width={64} height={64} alt="" loading="lazy" className={tile} />
                <span className="text-[13px]/[18px] text-center font-medium text-foreground min-[360px]:whitespace-nowrap md:text-[15px]/5">
                  {agent.name}
                </span>
              </li>
            ))}
            <li className="flex min-w-0 flex-col items-center gap-2.5 md:w-28 md:shrink-0 md:gap-3.5">
              <span className={`${tile} flex items-center justify-center rounded-xl bg-agent md:rounded-[14px]`}>
                <WandIcon className="size-7 md:size-[34px]" />
              </span>
              <span className="text-[13px]/[18px] text-center font-medium text-foreground min-[360px]:whitespace-nowrap md:text-[15px]/5">
                Your own
              </span>
            </li>
          </ul>
          {/* Dotted lines from each agent into the workspace. */}
          <div className="flex flex-col items-center gap-2 md:gap-0">
            <svg viewBox="0 0 356 64" width={356} height={64} className="h-auto w-[356px] max-w-full md:hidden" aria-hidden="true">
              {["M40 4 C40 40 166 28 166 62", "M132 4 C132 40 174 28 174 62", "M224 4 C224 40 182 28 182 62", "M316 4 C316 40 190 28 190 62"].map(
                (d) => (
                  <path key={d} d={d} fill="none" stroke="var(--color-border-focus)" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="3 5" />
                ),
              )}
            </svg>
            <svg viewBox="0 0 664 88" width={664} height={88} className="hidden shrink-0 md:block" aria-hidden="true">
              {["M56 4 C56 56 314 40 314 86", "M240 4 C240 56 326 40 326 86", "M424 4 C424 56 338 40 338 86", "M608 4 C608 56 350 40 350 86"].map(
                (d) => (
                  <path key={d} d={d} fill="none" stroke="var(--color-border-focus)" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="3 5" />
                ),
              )}
            </svg>
            <div className="flex flex-col items-center gap-2.5 md:gap-3.5">
              <AppIcon id="agents-workspace" className="size-[60px] md:size-[72px]" />
              <span className="text-[14px]/5 font-medium text-foreground md:text-[15px]/5">Your workspace</span>
            </div>
          </div>
        </div>

        <div className="flex w-full flex-col items-center gap-2.5 lg:w-auto lg:gap-3">
          <div className="flex w-full items-start gap-2.5 rounded-xl border border-border bg-background py-3.5 pr-2 pl-4 lg:h-[52px] lg:w-auto lg:items-center lg:gap-3.5 lg:py-0 lg:pl-5">
            <code className="flex min-w-0 grow gap-2.5 pt-[3px] font-mono text-[14px]/[22px] lg:gap-3.5 lg:pt-0 lg:text-[15px]/6">
              <span className="text-muted-foreground select-none" aria-hidden="true">
                $
              </span>
              <span className="min-w-0 text-foreground lg:whitespace-pre">{COMMAND}</span>
            </code>
            <CopyButton text={COMMAND} label="Copy command" className="size-8 rounded-md lg:size-9 lg:rounded-lg" />
          </div>
          <p className="text-center text-[14px]/5 text-muted-foreground">
            One line in Claude Code. Other agents connect from their MCP settings.
          </p>
        </div>
      </div>
    </section>
  );
}
