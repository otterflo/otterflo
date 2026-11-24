import { cn } from "@otterflo/ui/lib/utils";

/*
 * The tools spotted on a company's site, drawn as the boards draw them: a coloured tile with a
 * simple mark or the tool's initial, never a pasted logo.
 */

const COLORS: Record<string, string> = {
  intercom: "#0057FF",
  hubspot: "#FF7A59",
  stripe: "#635BFF",
  segment: "#52BD94",
  zendesk: "#17494D",
  crisp: "#1972F5",
  drift: "#0094FF",
  "google-analytics": "#E37400",
  "google-tag-manager": "#246FDB",
  notion: "#0E0F12",
  linear: "#5E6AD2",
  github: "#181717",
  shopify: "#5E8E3E",
  mailchimp: "#B8860B",
  calendly: "#006BFF",
  hotjar: "#FD3A5C",
  posthog: "#1D4AFF",
  plausible: "#5850EC",
  typeform: "#262627",
  helpscout: "#1292EE",
  freshdesk: "#25C16F",
  salesforce: "#00A1E0",
  wordpress: "#21759B",
  webflow: "#4353FF",
};

/** A tool's tile, 16 to 28px. Unknown tools get their initial on grey. */
export function DrawnToolTile({ id, name, size = 20, className }: { id: string; name: string; size?: 16 | 20 | 28; className?: string }) {
  const color = COLORS[id] ?? COLORS[id.replace(/[^a-z]/g, "")];
  const radius = size === 28 ? 7 : size === 20 ? 5 : 4;
  return (
    <span
      role="img"
      aria-label={name}
      className={cn("inline-flex shrink-0 items-center justify-center text-white", !color && "border border-border bg-muted text-muted-foreground", className)}
      style={{ width: size, height: size, borderRadius: radius, backgroundColor: color }}
    >
      <Mark id={id} name={name} size={size} />
    </span>
  );
}

function Mark({ id, name, size }: { id: string; name: string; size: number }) {
  const icon = Math.round(size * 0.58);
  if (id === "intercom") {
    return (
      <svg viewBox="0 0 24 24" width={icon} height={icon} aria-hidden>
        <rect x="3" y="3" width="18" height="18" rx="4" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M8 7.5V12.5 M11 6.5V13.5 M14 6.5V13.5 M17 7.5V12.5 M7.5 16C10.5 18 13.5 18 16.5 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      </svg>
    );
  }
  if (id === "hubspot") {
    return (
      <svg viewBox="0 0 24 24" width={icon} height={icon} aria-hidden>
        <circle cx="15" cy="14" r="4" fill="none" stroke="currentColor" strokeWidth="2.25" />
        <path d="M15 10V5.5 M11.8 11.6L5.5 6.5 M12 16.5L8 19.5" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" />
        <circle cx="15" cy="4.5" r="1.6" fill="currentColor" />
      </svg>
    );
  }
  return (
    <span className="font-bold" style={{ fontSize: Math.round(size * 0.55), lineHeight: 1 }}>
      {name.charAt(0).toUpperCase()}
    </span>
  );
}
