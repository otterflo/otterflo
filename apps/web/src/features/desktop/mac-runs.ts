import { runsWithText } from "@/features/runners/macs";
import { bridgeErrorCode, bridgeErrorMessage, type MacRuns, type WhenAway } from "./bridge";

/*
 * D19, "Run my tasks on this Mac", in words: what the card says, its "If this Mac sleeps" choices,
 * and the one line it shows when the app can't turn it on. Plain functions, tested on their own
 * (__tests__/mac-runs.test.ts).
 */

/** "If this Mac sleeps" (D19), in the select's order. */
export const WHEN_AWAY_OPTIONS: ReadonlyArray<{ value: WhenAway; label: string }> = [
  { value: "ask", label: "Ask me to finish in the cloud" },
  { value: "wait", label: "Wait for this Mac" },
];

export function whenAwayLabel(value: WhenAway | null | undefined): string {
  return WHEN_AWAY_OPTIONS.find((option) => option.value === value)?.label ?? WHEN_AWAY_OPTIONS[0]!.label;
}

/** The line under the title: "Tasks you start can run here with your own Claude Code. Pick “Alex’s Mac” when you start one." */
export function macRunsDescription(name: string): string {
  return `Tasks you start can run here with your own Claude Code. Pick “${name}” when you start one.`;
}

/** D19's "Runs with": "Your Claude Code · Max plan". */
export function macRunsWith(macRuns: Pick<MacRuns, "claudeCode"> | null | undefined): string {
  return runsWithText(macRuns?.claudeCode.plan);
}

/** The adapter's install line, when the app didn't find it (contracts/desktop.md, "The bridge"). */
export const ADAPTER_MISSING = "Claude Code’s ACP adapter isn’t installed. Install it with npm install -g @agentclientprotocol/claude-agent-acp.";

/**
 * The one line the card shows when something stands in the way, or null: the app's refusal when
 * turning it on failed, else the state's own message (a token the API refused).
 */
export function macRunsProblem(macRuns: Pick<MacRuns, "state" | "message"> | null | undefined, failure: unknown): string | null {
  if (failure) {
    switch (bridgeErrorCode(failure)) {
      case "adapter_not_found":
        return ADAPTER_MISSING;
      case "claude_not_found":
        return "Claude Code isn’t installed on this Mac.";
      case "not_a_drive":
        return "Turn this workspace on as a drive or a folder first.";
      default:
        return bridgeErrorMessage(failure);
    }
  }
  if (macRuns?.state === "error") return macRuns.message?.trim() || "Otterflo turned this Mac’s token down. Turn it off and on again.";
  return null;
}
