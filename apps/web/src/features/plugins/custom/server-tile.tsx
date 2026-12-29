import { ColorIcon } from "@otterflo/ui/components/color-icon";

/**
 * A custom plugin's mark: Plugins' own icon, the same for every server a workspace adds,
 * since a server brings no artwork Otterflo has checked. The side panel's strips, the Plugins page
 * and the server's page draw it.
 */
export function CustomServerTile({ size = 28, className }: { size?: number; className?: string }) {
  return <ColorIcon name="plugins" size={size} className={className} data-glyph="custom" />;
}
