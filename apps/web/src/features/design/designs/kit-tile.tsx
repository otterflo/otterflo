import { useMemo, useState } from "react";
import { fontStack } from "@otterflo/design";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { cn } from "@otterflo/ui/lib/utils";
import { menuIcon } from "@/features/icons/drawings";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { pathOf } from "@/lib/tree/tree-state";
import { parseColorsMd, tokensFromColors } from "../brand-kit/colors";
import { useDocumentStyle, useKitColorsText, useKitCss, useKitFileUrls, useKitFolder, useKitLogoPaths, useKitTokens } from "../brand-kit/kit-data";
import { useNear } from "../use-near";
import { kitLogo, kitLook, nameSize, type KitLook } from "./kit-look";
import type { DesignEntry } from "./list";
import { logoGroundOf, type LogoGround } from "./logo-ground";

/*
 * A brand kit's picture on the wall, made from the kit itself: its name on its main color, its first
 * colors, its letters and its mark. It is read near the screen only, like a design's.
 */

/** Its size as it is drawn. The wall scales it to its column. */
const WIDTH = 204;
const HEIGHT = 220;
/** Its height for its width. */
export const KIT_RATIO = HEIGHT / WIDTH;

export function KitTilePicture({ design, width }: { design: DesignEntry; width: number }) {
  const [box, near] = useNear();
  return (
    <span ref={box} aria-hidden className="flex min-w-0 flex-1">
      {near ? <KitPicture design={design} width={width} /> : null}
    </span>
  );
}

function KitPicture({ design, width }: { design: DesignEntry; width: number }) {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const folder = useKitFolder(pathOf(state, design.node.id) ?? design.node.path);
  const tokens = useKitTokens(folder);
  // A kit that has only the colors it was started with is drawn from those.
  const colors = useKitColorsText(folder);
  const logos = useKitLogoPaths(folder, tokens.kit);
  const kit = useMemo(
    () => tokens.kit ?? (colors !== null && parseColorsMd(colors).colors.length > 0 ? tokensFromColors(colors, { name: workspace.name, logos }) : null),
    [tokens.kit, colors, workspace.name, logos],
  );
  const logo = useMemo(() => kitLogo(logos), [logos]);
  const urls = useKitFileUrls(folder, useMemo(() => (logo ? [logo] : []), [logo]));
  useDocumentStyle(useKitCss(folder, kit).fontFaces);
  const look = useMemo(() => (kit ? kitLook(kit) : null), [kit]);
  if (tokens.loading) return null;
  if (!look) {
    return (
      <span className="m-auto flex">
        <ColorIcon name={menuIcon("design")} className="size-10" />
      </span>
    );
  }
  return <KitDrawing look={look} logo={logo ? { url: urls.get(logo) ?? null } : null} width={width} />;
}

const LINE = "inset 0 0 0 0.75px rgb(14 15 18 / 0.12)";

/** The picture itself, on white in light and in dark, as a design keeps its own colors. */
export function KitDrawing({ look, logo, width }: { look: KitLook; /** Null: it has none, and the first letter of its name stands there. */ logo: { url: string | null } | null; width: number }) {
  const { main, ink } = look;
  const fontFamily = look.family ? fontStack(look.family) : undefined;
  const tint = `color-mix(in oklab, ${main.color} 10%, #FFFFFF)`;
  return (
    <span className="block shrink-0 origin-top-left bg-white" style={{ width: WIDTH, height: HEIGHT, transform: `scale(${width / WIDTH})` }}>
      <span className="flex h-full flex-col gap-[5px] p-[7px]">
        <span className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-[11px] px-3" style={{ background: main.color, boxShadow: main.light ? LINE : undefined }}>
          <span
            className="line-clamp-2 leading-[1.1] font-bold tracking-[-0.045em]"
            style={{ color: main.darkText ? ink : "#FFFFFF", fontFamily, fontSize: nameSize(look.name) }}
          >
            {look.name}
          </span>
        </span>
        <span className="flex h-12 shrink-0 gap-1 empty:hidden">
          {look.swatches.map((each, index) => (
            <span
              key={index}
              className="flex min-w-0 flex-1 items-end overflow-hidden rounded-[9px] px-[5px] pb-[4.5px]"
              style={{ background: each.color, boxShadow: each.light ? LINE : undefined }}
            >
              <span className="line-clamp-2 min-w-0 text-[5.5px] leading-[6.5px] font-semibold" style={{ color: each.darkText ? ink : "#FFFFFF" }}>
                {each.name}
              </span>
            </span>
          ))}
        </span>
        <span className="flex h-[72px] shrink-0 gap-[5px]">
          <span
            className="flex min-w-0 flex-1 items-end justify-between gap-1 overflow-hidden rounded-[11px] px-2.5 pb-2"
            style={{ background: tint, boxShadow: main.light ? LINE : undefined, color: ink, fontFamily }}
          >
            <span className="text-[46px] leading-[48px] font-bold tracking-[-0.05em]">Aa</span>
            <span className="flex min-w-0 flex-col pb-0.5 text-[8px] leading-[11px]">
              {look.letters.map((word, index) => (
                <span key={word} className={index === 0 ? "truncate font-bold" : "truncate"}>
                  {word}
                </span>
              ))}
            </span>
          </span>
          {logo ? (
            <Logo url={logo.url} ink={ink} tint={tint} />
          ) : (
            <span className={LOGO_BLOCK} style={{ background: ink }}>
              <span className="text-[34px] leading-none font-bold text-white" style={{ fontFamily }}>
                {look.name.trim().charAt(0).toUpperCase()}
              </span>
            </span>
          )}
        </span>
      </span>
    </span>
  );
}

const LOGO_BLOCK = "flex size-[72px] shrink-0 items-center justify-center overflow-hidden rounded-[11px]";

/** The logo on the ground that hides none of it, which only the picture itself can tell. */
function Logo({ url, ink, tint }: { url: string | null; ink: string; tint: string }) {
  const [shown, setShown] = useState<{ url: string; ground: LogoGround; wide: boolean } | null>(null);
  const known = shown?.url === url ? shown : null;
  return (
    <span
      className={cn(LOGO_BLOCK, known?.wide ? "p-2" : "p-3.5")}
      style={known === null ? { background: tint } : known.ground === "ink" ? { background: ink } : { background: "#FFFFFF", boxShadow: LINE }}
    >
      {url ? (
        <img
          src={url}
          alt=""
          draggable={false}
          onLoad={({ currentTarget: image }) => setShown({ url, ground: logoGroundOf(image, ink), wide: image.naturalWidth > 1.5 * image.naturalHeight })}
          className={cn("max-h-full max-w-full object-contain", known === null && "opacity-0")}
        />
      ) : null}
    </span>
  );
}
