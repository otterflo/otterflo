import Link from "next/link";

const BLEND_STOPS: [number, string][] = [
  [0.05, "#4A12E0"],
  [0.43, "#FF2E8A"],
  [0.56, "#FF4A2A"],
  [0.84, "#FFD24D"],
];

/** The otter's white shape, on the 32 grid. `fill` paints the eyes and nose. */
function OtterShape({ fill }: { fill: string }) {
  return (
    <>
      <rect x="6.2" y="8.3" width="2.6" height="2.6" rx="0.8" fill="#FFFFFF" />
      <rect x="23.2" y="8.3" width="2.6" height="2.6" rx="0.8" fill="#FFFFFF" />
      <rect x="6.5" y="8.7" width="19" height="12.6" rx="6" fill="#FFFFFF" />
      <rect x="9.2" y="15.9" width="6.8" height="7.8" rx="3" fill="#FFFFFF" />
      <rect x="16" y="15.9" width="6.8" height="7.8" rx="3" fill="#FFFFFF" />
      <rect x="10.6" y="11.7" width="2.2" height="2.2" rx="0.55" fill={fill} />
      <rect x="19.2" y="11.7" width="2.2" height="2.2" rx="0.55" fill={fill} />
      <rect x="15.4" y="17.1" width="1.2" height="7" fill={fill} />
      <rect x="13.6" y="14.9" width="4.8" height="2.8" rx="1.3" fill={fill} />
      <rect x="3.2" y="17.9" width="3.4" height="0.9" rx="0.45" fill="#FFFFFF" />
      <rect x="3.2" y="19.9" width="3.4" height="0.9" rx="0.45" fill="#FFFFFF" />
      <rect x="25.4" y="17.9" width="3.4" height="0.9" rx="0.45" fill="#FFFFFF" />
      <rect x="25.4" y="19.9" width="3.4" height="0.9" rx="0.45" fill="#FFFFFF" />
    </>
  );
}

/** The app icon: the otter on the blend tile. `id` must be unique on the page (it names the gradient). */
export function AppIcon({ id, className }: { id: string; className?: string }) {
  const gradient = `blend-${id}`;
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="1.6" y1="30.4" x2="30.4" y2="1.6">
          {BLEND_STOPS.map(([offset, color]) => (
            <stop key={offset} offset={offset} stopColor={color} />
          ))}
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="7.36" fill={`url(#${gradient})`} />
      <OtterShape fill={`url(#${gradient})`} />
    </svg>
  );
}

/** The otter alone, white, as on the closing poster. */
export function OtterMark({ id, className }: { id: string; className?: string }) {
  const gradient = `mark-${id}`;
  const stops: [number, string][] = [
    [0.04, "#4A12E0"],
    [0.1, "#632ED5"],
    [0.15, "#793ACB"],
    [0.2, "#9040C1"],
    [0.25, "#A843B6"],
    [0.3, "#C043AB"],
    [0.35, "#D740A0"],
    [0.4, "#F03793"],
    [0.43, "#FF2E8A"],
    [0.475, "#FF3B6F"],
    [0.5, "#FF415F"],
    [0.525, "#FF454D"],
    [0.56, "#FF4A2A"],
    [0.6, "#FF622F"],
    [0.65, "#FF7C35"],
    [0.7, "#FF923B"],
    [0.75, "#FFA941"],
    [0.8, "#FFBE47"],
    [0.85, "#FFD24D"],
  ];
  return (
    <svg viewBox="3.2 8.3 25.6 15.4" className={className} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient
          id={gradient}
          gradientUnits="userSpaceOnUse"
          x1="-13.44"
          y1="-151.662"
          x2="178.56"
          y2="40.338"
        >
          {stops.map(([offset, color]) => (
            <stop key={offset} offset={offset} stopColor={color} />
          ))}
        </linearGradient>
      </defs>
      <OtterShape fill={`url(#${gradient})`} />
    </svg>
  );
}

/** The logo: app icon and wordmark, linking home. */
export function Logo({ id, tone = "light" }: { id: string; tone?: "light" | "dark" }) {
  return (
    <Link
      href="/"
      aria-label="Otterflo home"
      className={`-mx-1.5 flex items-center gap-2 rounded-lg px-1.5 transition-colors md:gap-2.5 ${tone === "dark" ? "focus-visible:bg-dark-muted" : "focus-visible:bg-black/5"}`}
    >
      <AppIcon id={id} className="size-[26px] shrink-0 md:size-7" />
      <span
        className={`font-display text-[20px]/[26px] font-extrabold tracking-[-0.02em] md:text-[22px]/[28px] ${
          tone === "dark" ? "text-dark-foreground" : "text-foreground"
        }`}
      >
        Otterflo
      </span>
    </Link>
  );
}
