import { ColorIcon } from "@otterflo/ui/components/color-icon";
import {
  CheckmarkSquare02Icon,
  Clock01Icon,
  File01Icon,
  FlashIcon,
  GithubIcon,
  Mail01Icon,
  MailReply01Icon,
  Plug01Icon,
  PlayIcon,
  WebhookIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { EventKind, Firing, FiringKind, PluginEvent, Routine, Trigger } from "./types";

/*
 * What the Routines screens share: an icon for each way a routine starts, and its own mark.
 */

/** A plugin trigger's mark: a plug. */
export const PLUGIN_ICON = Plug01Icon;

export const TRIGGER_ICONS: Record<Trigger["kind"] | FiringKind, IconSvgElement> = {
  schedule: Clock01Icon,
  event: FlashIcon,
  webhook: WebhookIcon,
  manual: PlayIcon,
  github: GithubIcon,
  plugin: PLUGIN_ICON,
};

/** An event's mark: a plug for one Otterflo no longer offers. */
export const eventIcon = (event: string): IconSvgElement => EVENT_ICONS[event as PluginEvent] ?? PLUGIN_ICON;

/** What happens in a plugin account. */
export const EVENT_ICONS: Record<PluginEvent, IconSvgElement> = {
  "email.received": Mail01Icon,
  "email.reply": MailReply01Icon,
};

/** A file, a task, or a flash for some of both. */
function changeIcon(kinds: readonly EventKind[]): IconSvgElement {
  if (kinds.length && kinds.every((kind) => kind.startsWith("file."))) return File01Icon;
  return kinds.length && kinds.every((kind) => kind.startsWith("task.")) ? CheckmarkSquare02Icon : TRIGGER_ICONS.event;
}

/** What starts it, as an icon: a clock, a file, a task, an email. */
export function triggerIcon(trigger: Trigger): IconSvgElement {
  if (trigger.kind === "plugin") return eventIcon(trigger.event);
  return trigger.kind === "event" ? changeIcon(trigger.on) : TRIGGER_ICONS[trigger.kind];
}

/** What started it that time. A trigger that is gone by now still has its kind. */
export function startIcon({ trigger, changes }: Pick<Firing, "trigger" | "changes">, { triggers }: Pick<Routine, "triggers">): IconSvgElement {
  if (trigger.kind === "event" && changes?.length) return changeIcon(changes.map(({ kind }) => kind));
  const now = triggers.find(({ id }) => id === trigger.id);
  return now ? triggerIcon(now) : (TRIGGER_ICONS[trigger.kind] ?? TRIGGER_ICONS.event);
}
