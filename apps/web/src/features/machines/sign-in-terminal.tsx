import { useEffect, useRef, useState } from "react";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { Cancel01Icon, CheckmarkCircle02Icon, ComputerTerminal01Icon, HugeiconsIcon, InformationCircleIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { closeTerminal, readTerminal, resizeTerminal, typeInto, wantsCode } from "./terminal-stream";
import type { TerminalEvent } from "./types";
import { endedLine } from "./words";
import { codeMetrics } from "@/lib/platform";

/** The code font (docs/design.md, "Type"): VS Code's, each system's own. */
const CODE_FONT = 'Menlo, Monaco, Consolas, "Droid Sans Mono", "Courier New", monospace';

/*
 * Sign in to Claude (contracts/agent-runs.md, "Signing in"): Claude Code's own `claude auth login`
 * in the person's cloud machine, relayed as a terminal. Its link opens claude.ai in a new tab; the
 * person signs in there and pastes back the code claude.ai shows, in the terminal or the field
 * under it. Nothing of the screen is kept: it lives in this page while it is open.
 */

/** Where the terminal's bytes come from and its keys go: the API, or a gallery's script. */
export interface TerminalLink {
  read: (onEvent: (event: TerminalEvent) => void, signal: AbortSignal) => Promise<void>;
  type: (text: string) => Promise<boolean>;
  resize: (cols: number, rows: number) => Promise<boolean>;
  close: () => Promise<boolean>;
}

export function apiTerminalLink(machineId: string, terminalId: string): TerminalLink {
  return {
    read: (onEvent, signal) => readTerminal(machineId, terminalId, onEvent, signal),
    type: (text) => typeInto(machineId, terminalId, text),
    resize: (cols, rows) => resizeTerminal(machineId, terminalId, cols, rows),
    close: () => closeTerminal(machineId, terminalId),
  };
}

type Ended = Extract<TerminalEvent, { type: "ended" }>;

const THEME = { background: "#111113", foreground: "#e6e6e9", cursor: "#e6e6e9", selectionBackground: "#3a3a40" };

export function SignInTerminal({ link, expiresAt, onDone }: { link: TerminalLink; expiresAt: string; onDone: (ended: Ended | null) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [ended, setEnded] = useState<Ended | null>(null);
  const [asking, setAsking] = useState(false);
  const [code, setCode] = useState("");
  // Keystrokes go one after another, in order.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const send = (text: string) => {
    queue.current = queue.current.then(() => link.type(text));
    return queue.current;
  };

  useEffect(() => {
    if (!host.current) return;
    const terminal = new Terminal({
      cols: 100,
      rows: 30,
      // The code font, like --font-mono (docs/design.md, "Type").
      fontFamily: CODE_FONT,
      // VS Code's size on this system (12 on the Mac, else 14), as its terminal uses.
      fontSize: codeMetrics().size,
      cursorBlink: true,
      convertEol: false,
      theme: THEME,
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    // The sign-in link opens claude.ai in a new tab, in the person's own browser.
    terminal.loadAddon(new WebLinksAddon((_event, uri) => window.open(uri, "_blank", "noopener,noreferrer")));
    terminal.open(host.current);
    let screen = "";
    const decoder = new TextDecoder();
    const sized = () => {
      try {
        fit.fit();
      } catch {
        // Not laid out yet.
      }
    };
    sized();
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const resized = terminal.onResize(({ cols, rows }) => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => void link.resize(cols, rows), 150);
    });
    const typed = terminal.onData((data) => void send(data));
    const observer = new ResizeObserver(sized);
    observer.observe(host.current);
    void link.resize(terminal.cols, terminal.rows);
    terminal.focus();
    const controller = new AbortController();
    void link.read((event) => {
      if (event.type === "output") {
        terminal.write(event.bytes);
        screen = (screen + decoder.decode(event.bytes, { stream: true })).slice(-4000);
        if (wantsCode(screen)) setAsking(true);
      } else {
        setEnded(event);
        setAsking(false);
      }
    }, controller.signal);
    return () => {
      controller.abort();
      observer.disconnect();
      resized.dispose();
      typed.dispose();
      clearTimeout(resizeTimer);
      terminal.dispose();
    };
    // The link is the terminal's for its whole life: one terminal per mount.
  }, []);

  const closes = new Date(expiresAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const result = ended ? endedLine(ended) : null;
  return (
    <div className="flex flex-col gap-3">
      {result ? (
        <div
          role="status"
          className={cn("flex items-start gap-3 rounded-xl border px-3.5 py-3", result.ok ? "border-success/40 bg-success/10" : "border-line-raised bg-card")}
        >
          <HugeiconsIcon icon={result.ok ? CheckmarkCircle02Icon : InformationCircleIcon} strokeWidth={1.75} aria-hidden className={cn("mt-px size-4 shrink-0", result.ok ? "text-success" : "text-muted-foreground")} />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm font-medium text-foreground">{result.title}</span>
            {result.detail ? <span className="text-xs text-muted-foreground">{result.detail}</span> : null}
          </div>
          <Button size="sm" variant={result.ok ? "default" : "outline"} onClick={() => onDone(ended)}>
            {result.ok ? "Done" : "Back"}
          </Button>
        </div>
      ) : (
        <ol className="flex flex-col gap-1 rounded-xl border border-line-raised bg-card px-3.5 py-3 text-xs text-muted-foreground">
          <li className={cn(!asking && "text-foreground")}>1. Open the link below. It goes to claude.ai, in a new tab.</li>
          <li>2. Sign in there with your own Claude account.</li>
          <li className={cn(asking && "font-medium text-foreground")}>3. claude.ai shows you a code: paste it into the terminal, or the field under it, and press Enter.</li>
        </ol>
      )}
      <div className="overflow-hidden rounded-xl border border-line-raised bg-[#111113]">
        <div className="flex h-8 items-center gap-2 border-b border-white/10 px-3 text-xs text-white/60">
          <HugeiconsIcon icon={ComputerTerminal01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
          <span className="flex-1 truncate">Sign in to Claude · your cloud machine</span>
          {ended ? null : <span className="tabular-nums">Closes at {closes}</span>}
          {ended ? null : (
            <button
              type="button"
              aria-label="Close the sign-in"
              className="flex size-6 items-center justify-center rounded-sm text-white/60 outline-none hover:bg-white/10 hover:text-white focus-visible:bg-white/10 focus-visible:text-white"
              onClick={() => void link.close()}
            >
              <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} className="size-3.5" />
            </button>
          )}
        </div>
        <div ref={host} aria-label="Sign-in terminal" className={cn("h-[420px] px-2 py-1.5", ended && "opacity-60")} />
      </div>
      {ended ? null : (
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const value = code.trim();
            if (!value) return;
            void send(`${value}\r`);
            setCode("");
          }}
        >
          <Input
            aria-label="The code from claude.ai"
            placeholder={asking ? "Paste the code claude.ai shows you" : "The code from claude.ai, once it shows you one"}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            className={cn("text-xs", asking && "border-primary")}
          />
          <Button type="submit" disabled={!code.trim()}>
            Send code
          </Button>
        </form>
      )}
    </div>
  );
}
