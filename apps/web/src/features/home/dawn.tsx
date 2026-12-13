import { cn } from "@otterflo/ui/lib/utils";

/*
 * First light (Paper "Otterflo — First Light", Home, "First Light · dawn"): a sunrise over the
 * water along the top of Home, above the greeting. Decorative only. The sky stretches with the
 * band; the hills, the horizon and the haze stretch across its width; the sun, its rays and its
 * reflection keep their shape in the middle. Dark mode draws the same scene before dawn.
 */

/** The art's own box (the board's 1120 × 167). */
const ART = { width: 1120, height: 167 } as const;

const RAYS =
  "M522 96l-11 0M522.33 91.04l-5.95 -0.78M523.29 86.16l-10.63 -2.85M524.89 81.46l-5.54 -2.3M527.09 77l-9.53 -5.5M529.85 72.87l-4.76 -3.65M533.13 69.13l-7.78 -7.78M536.87 65.85l-3.65 -4.76M541 63.09l-5.5 -9.53M545.46 60.89l-2.3 -5.54M550.16 59.29l-2.85 -10.63M555.04 58.33l-0.78 -5.95M560 58l0 -11M564.96 58.33l0.78 -5.95M569.84 59.29l2.85 -10.63M574.54 60.89l2.3 -5.54M579 63.09l5.5 -9.53M583.13 65.85l3.65 -4.76M586.87 69.13l7.78 -7.78M590.15 72.87l4.76 -3.65M592.91 77l9.53 -5.5M595.11 81.46l5.54 -2.3M596.71 86.16l10.63 -2.85M597.67 91.04l5.95 -0.78M598 96l11 0";
const REFLECTION =
  "M538 100q22 1.2 44 0M536.8 104.4q24 1.37 48 0M528.3 108.8q30 1.54 60 0M522.5 113.2q40 1.71 80 0M502.8 117.6q54 1.88 108 0M491.9 122q72 2.05 144 0M461.5 126.4q94 2.22 188 0M445 130.8q120 2.39 240 0M404.6 135.2q150 2.56 300 0M381.7 139.6q184 2.73 368 0";

export function Dawn({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      data-slot="dawn"
      className={cn(
        // The sky (styles.css, "dawn-sky") is measured from the horizon up, so a taller band only adds sky.
        "dawn-sky pointer-events-none relative min-h-[167px] overflow-clip select-none",
        className,
      )}
    >
      {/* The glow around the sun. */}
      <div className="dawn-glow absolute inset-x-0 bottom-0 h-[167px]" />
      {/* Hills, the horizon and the haze, across the whole width. */}
      <svg viewBox={`0 0 ${ART.width} ${ART.height}`} preserveAspectRatio="none" className="absolute inset-x-0 bottom-0 h-[167px] w-full">
        <path d="M0 84Q55 71 117 86T235 91T360 94L565 96H0Z M1120 75Q1058 58 992 80T867 89T737 93L574 96H1120Z" className="fill-[#A2B4E9] opacity-55 dark:fill-[#2B4382]" />
        <path d="M0 78C116 80 122 101 237 91Q268 91 334 96H0Z M1120 85C1045 73 1030 93 841 96H1120Z" className="fill-[#819FDF] opacity-65 dark:fill-[#223772]" />
        <path d="M0 96H1120" vectorEffect="non-scaling-stroke" className="fill-none stroke-[#F3E0D8] dark:stroke-[#4A4A7A]" />
        <path
          d="M0 101h254m26 0h157m249 0h144m35 0h255M0 109h120m57 0h130m515 0h150m51 0h97M0 117h200m768 0h152"
          vectorEffect="non-scaling-stroke"
          className="fill-none stroke-[#B4CAED] opacity-50 dark:stroke-[#3550A0]"
        />
      </svg>
      {/* The sun, its rays and its reflection, centered at their own size. */}
      <svg
        viewBox={`0 0 ${ART.width} ${ART.height}`}
        width={ART.width}
        height={ART.height}
        className="absolute bottom-0 left-1/2 max-w-none -translate-x-1/2"
      >
        <path d="M529 96a31 31 0 0 1 62 0Z" className="fill-[#FFAB75] dark:fill-[#F08E5E]" />
        <path d={RAYS} strokeWidth="1.2" strokeLinecap="round" className="fill-none stroke-[#EE9462] dark:stroke-[#D9845A] dark:opacity-70" />
        <path d={REFLECTION} strokeWidth="1.35" strokeLinecap="round" className="fill-none stroke-[#FFC193] opacity-70 dark:opacity-40" />
      </svg>
    </div>
  );
}
