import { useState } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { teamGradient } from "@otterflo/ui/lib/team-colors";
import { useApiImage } from "@/features/desktop/api-image";

const HEX = /^#[0-9a-f]{6}$/i;

/** White or ink on a brand color, whichever reads better. */
function letterColor(hex: string): string {
  const channel = (index: number) => {
    const c = parseInt(hex.slice(index, index + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return 1.05 / (luminance + 0.05) >= (luminance + 0.05) / 0.05 ? "#FFFFFF" : "#0E0F12";
}

/**
 * A workspace's square (W02, title bar, switcher): its logo when it has one (`logo` on `/v1/me`,
 * contracts/product-api.md), else its first letter on its brand color, else on the indigo
 * gradient. 20px with radius 5 in the switcher and the onboarding field.
 */
export function WorkspaceAvatar({
  name,
  logo,
  color,
  size = 20,
  className,
}: {
  name: string;
  logo?: string | null;
  color?: string | null;
  size?: 16 | 20 | 24 | 28 | 32;
  className?: string;
}) {
  // A logo that doesn't load (deleted, or the session ended) falls back to the letter. In the
  // desktop app it is fetched with the account's token first (features/desktop/api-image.ts).
  const [failed, setFailed] = useState<string | null>(null);
  const src = useApiImage(logo);
  const box = cn(size === 16 && "size-4 rounded-[4px]", size === 20 && "size-5 rounded-[5px]", size === 24 && "size-6 rounded-sm", size === 28 && "size-7 rounded-[7px]", size === 32 && "size-8 rounded-md");
  if (logo && failed !== logo && src !== null) {
    // Still loading: an empty square of the same size, so the letter doesn't flash first.
    if (src === undefined) return <span aria-hidden className={cn("shrink-0 bg-muted", box, className)} />;
    return <img src={src} alt="" aria-hidden onError={() => setFailed(logo)} className={cn("shrink-0 object-cover", box, className)} />;
  }
  const brand = color && HEX.test(color) ? color : null;
  const letter = name.trim().charAt(0).toUpperCase() || "?";
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex shrink-0 items-center justify-center font-bold",
        box,
        size === 16 && "text-[9px] leading-[10px]",
        size === 20 && "text-[11px] leading-3",
        size === 24 && "text-xs leading-[14px]",
        size === 28 && "text-[13px] leading-4",
        size === 32 && "text-sm leading-4",
        brand ? "" : "text-white",
        className,
      )}
      style={brand ? { backgroundColor: brand, color: letterColor(brand) } : { backgroundImage: teamGradient("indigo").gradient }}
    >
      {letter}
    </span>
  );
}
