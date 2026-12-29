import { describe, expect, it } from "vitest";
import { CheckmarkSquare02Icon, Clock01Icon, File01Icon, FlashIcon, GithubIcon, Mail01Icon, Plug01Icon, WebhookIcon } from "@otterflo/ui/lib/icons";
import { startIcon, triggerIcon } from "../bits";
import type { EventKind, Firing, FiringKind, PluginTrigger, Trigger } from "../types";

const onChange = (...on: EventKind[]): Trigger => ({ id: "e", kind: "event", on, path: null, status: null });
const email: PluginTrigger = { id: "m", kind: "plugin", accountId: "a", account: null, event: "email.received", conditions: [] };

describe("a routine's icons", () => {
  it("say what starts it", () => {
    expect(triggerIcon({ id: "s", kind: "schedule", cron: "0 8 * * 1", timeZone: "UTC", nextAt: null })).toBe(Clock01Icon);
    expect(triggerIcon(onChange("file.created", "file.updated"))).toBe(File01Icon);
    expect(triggerIcon(onChange("task.status_changed"))).toBe(CheckmarkSquare02Icon);
    expect(triggerIcon(onChange("file.created", "task.created"))).toBe(FlashIcon);
    expect(triggerIcon({ id: "g", kind: "github", on: ["check.failed"] })).toBe(GithubIcon);
    expect(triggerIcon(email)).toBe(Mail01Icon);
    // One saved before its event was taken away.
    expect(triggerIcon({ ...email, event: "chat.message.created" } as unknown as PluginTrigger)).toBe(Plug01Icon);
  });

  it("say what started it once, also when that way is gone", () => {
    const started = (kind: FiringKind, id: string | null, changes: Firing["changes"] = null) => startIcon({ trigger: { id, kind }, changes }, { triggers: [email, onChange("file.created", "task.created")] });
    expect(started("plugin", "m")).toBe(Mail01Icon);
    expect(started("plugin", "gone")).toBe(Plug01Icon);
    expect(started("webhook", "gone")).toBe(WebhookIcon);
    // What changed says more than what it listens to.
    expect(started("event", "e", [{ kind: "task.created", path: "/Development/tasks/DEV-219.md", by: null, at: "2026-12-27T09:00:00Z" }])).toBe(CheckmarkSquare02Icon);
    expect(started("event", "e")).toBe(FlashIcon);
  });
});
