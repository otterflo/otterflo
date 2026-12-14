/*
 * Made-up records for the gallery (./dev-gallery.tsx) and the tests: Acme's mail, a CRM deal and
 * a project's open RFIs, with the sample people (Alex Morgan, Sam Taylor, Dana Brooks) on
 * acme.example. Nothing here is anyone's real data.
 */

/** An answer's fenced record block around a value. */
export const recordFence = (value: unknown) => `\`\`\`record\n${typeof value === "string" ? value : JSON.stringify(value, null, 1)}\n\`\`\``;

/** Today at 9:12 in this browser's time, so the email reads "Today 9:12". */
function todayAt(hours: number, minutes: number, now: Date): string {
  const date = new Date(now);
  date.setHours(hours, minutes, 0, 0);
  return date.toISOString();
}

export function emailRecord(now: Date = new Date()) {
  return {
    source: { plugin: "Mail", account: "sam@acme.example", url: "https://mail.acme.example/messages/4821" },
    kind: "email",
    title: "Renewal terms for next year",
    subtitle: "Dana Brooks",
    when: todayAt(9, 12, now),
    person: { name: "Dana Brooks" },
    amount: null,
    meta: "To Sam Taylor · Cc Alex Morgan",
    body: "Hi Sam, we're happy to renew for another year. Two asks: move billing to annual, and add 15 seats from March 1. If you can send the updated order form by Friday, we'll sign next week.",
    attachments: [{ name: "Order form 2027.pdf", size: "220 KB", url: "https://mail.acme.example/messages/4821/attachments/1" }],
  };
}

export const DEAL_RECORD = {
  source: { plugin: "CRM", account: "Sales pipeline", url: "https://crm.acme.example/deals/2027-renewal" },
  kind: "deal",
  title: "Acme · 2027 renewal",
  subtitle: "Deal",
  amount: "$48,000",
  fields: [
    { label: "Stage", value: "Negotiation", tone: "warning" },
    { label: "Close date", value: "Dec 22" },
    { label: "Owner", value: "Sam Taylor" },
    { label: "Probability", value: "70%" },
    { label: "Seats", value: "60 → 75" },
    { label: "Billing", value: "Monthly → Annual" },
    { label: "Contact", value: "Dana Brooks" },
    { label: "Last activity", value: "Email, today" },
  ],
  note: "The seats and billing change come from Dana's email above; the deal itself hasn't been updated yet.",
};

const RFI = (number: number, subject: string, court: string, due: string, tone: string | null, body: string) => ({
  cells: [`#${number}`, subject, court, due],
  tones: [null, null, null, tone],
  body,
  url: `https://projects.acme.example/hq-fit-out/rfis/${number}`,
});

export const RFI_RECORDS = {
  source: { plugin: "Projects", account: "Acme HQ fit-out" },
  kind: "rfi",
  title: "Open RFIs",
  columns: ["RFI", "Subject", "Ball in court", "Due"],
  rows: [
    RFI(142, "Ceiling height at the level 3 corridor", "Architect", "Overdue", "destructive", "The ductwork in the level 3 corridor leaves 2.6 m under the ceiling grid; the drawings call for 2.7 m. **Can the ceiling drop 100 mm** between gridlines C and F, or does the duct need to be rerouted?"),
    RFI(145, "Fire-rated door hardware substitution", "Alex Morgan", "Dec 16", null, "The specified closers are back-ordered for 10 weeks. The supplier proposes an equal with the same fire rating; cut sheets are attached in the RFI."),
    RFI(147, "Slab penetration for the new riser", "Structural", "Dec 18", null, "A 300 mm core through the level 2 slab for the new riser. Please confirm the location clears the post-tensioning tendons."),
    RFI(148, "Lobby stone finish sample approval", "Dana Brooks", "Dec 19", null, "Two honed samples are on site. Pick one so the order can go in before the holiday break."),
    RFI(151, "HVAC diffuser layout in the boardroom", "MEP", "Dec 22", null, "The reflected ceiling plan and the mechanical drawings place the diffusers differently. Which one governs?"),
  ],
  note: "Only #142 is overdue; the architect has had it since Dec 2.",
};

/** A set of more rows than a table shows at first, for "Show N more". */
export function manyRows(count: number) {
  return {
    source: { plugin: "Database", account: "Acme analytics" },
    kind: "rows",
    title: "Invoices this quarter",
    columns: ["Invoice", "Customer", "Amount"],
    rows: Array.from({ length: count }, (_, index) => ({ cells: [`INV-${1000 + index}`, index % 2 ? "Acme Labs" : "Acme Studio", `$${(index + 1) * 120}`] })),
  };
}

/** Blocks that aren't records: they show as the code they are. */
export const INVALID_BLOCKS = {
  notJson: '```record\n{"source":{"plugin":"Mail"},"title":"Cut off mid-way\n```',
  noPlugin: recordFence({ source: { account: "sam@acme.example" }, title: "No plugin named" }),
};
