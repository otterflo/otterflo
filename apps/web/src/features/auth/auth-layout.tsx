import type { ReactNode } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { SHEET, SHEET_PADDING, SheetHead } from "./guest-frame";

/** What a sign-in page's sheet is made of (./guest-frame.tsx is the page around it): the page's title, and its fields one under the other. */
export function AuthCard({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn(SHEET, SHEET_PADDING, "gap-[18px]", className)}>
      <SheetHead />
      {children}
    </div>
  );
}

/** The Google "G" in its four colors. */
export function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden data-icon="inline-start">
      <path
        d="M22.56 12.25C22.56 11.47 22.49 10.72 22.36 10H12V14.26H17.92C17.66 15.63 16.88 16.79 15.71 17.57V20.34H19.28C21.36 18.42 22.56 15.6 22.56 12.25Z"
        fill="#4285F4"
      />
      <path
        d="M12 23C14.97 23 17.46 22.02 19.28 20.34L15.71 17.57C14.73 18.23 13.48 18.63 12 18.63C9.14 18.63 6.71 16.7 5.84 14.1H2.18V16.94C3.99 20.53 7.7 23 12 23Z"
        fill="#34A853"
      />
      <path
        d="M5.84 14.09C5.62 13.43 5.49 12.73 5.49 12C5.49 11.27 5.62 10.57 5.84 9.91V7.07H2.18C1.43 8.55 1 10.22 1 12C1 13.78 1.43 15.45 2.18 16.93L5.84 14.09Z"
        fill="#FBBC05"
      />
      <path
        d="M12 5.38C13.62 5.38 15.06 5.94 16.21 7.02L19.36 3.87C17.45 2.09 14.97 1 12 1C7.7 1 3.99 3.47 2.18 7.07L5.84 9.91C6.71 7.31 9.14 5.38 12 5.38Z"
        fill="#EA4335"
      />
    </svg>
  );
}

/**
 * Microsoft's logo as its brand guidelines draw it: four 10px squares, a 1px gap, on a 21px grid,
 * red #F25022, green #7FBA00, blue #00A4EF and yellow #FFB900.
 */
export function MicrosoftMark() {
  return (
    <svg viewBox="0 0 21 21" width="16" height="16" aria-hidden data-icon="inline-start">
      <rect x="0" y="0" width="10" height="10" fill="#F25022" />
      <rect x="11" y="0" width="10" height="10" fill="#7FBA00" />
      <rect x="0" y="11" width="10" height="10" fill="#00A4EF" />
      <rect x="11" y="11" width="10" height="10" fill="#FFB900" />
    </svg>
  );
}

/** "or" between the Google and Microsoft buttons and the form. */
export function OrDivider() {
  return (
    <div className="flex items-center gap-3" aria-hidden>
      <span className="h-px flex-1 bg-border" />
      <span className="text-xs text-muted-foreground">or</span>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}
