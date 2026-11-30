import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { at } from "@/lib/links";
import { cloudLinkQuery, storageKeyQuery } from "./api";
import { BannerCard } from "./cloud-bits";
import { cloudBanners, storageKeyMissing, wantsStorageKey, type BannerAction } from "./format";

/** Where the docs say how to update a self-hosted server. */
export const UPDATE_DOCS_URL = "https://github.com/otterflo/otterflo/releases";
/** docs/self-hosting/otterflo-cloud.md: what leaves the server when it links. */
export const WHAT_LEAVES_URL = "https://github.com/otterflo/otterflo/blob/main/docs/self-hosting/otterflo-cloud.md#what-leaves-your-server-when-you-link";
/** Moving files out of (and into) Otterflo Cloud storage, step by step. */
export const MOVING_STORAGE_URL = "https://github.com/otterflo/otterflo/blob/main/docs/self-hosting/otterflo-cloud.md#moving-files-in-and-out";
/** What turning encryption off means. */
export const ENCRYPTION_DOCS_URL = "https://github.com/otterflo/otterflo/blob/main/docs/self-hosting/storage.md#encryption";

/** What Settings › Otterflo Cloud opens when another page's banner sends a server admin there. */
export interface CloudPageSearch {
  start?: "link" | "paste";
}

export function validateCloudSearch(search: Record<string, unknown>): CloudPageSearch {
  return { start: search.start === "link" || search.start === "paste" ? search.start : undefined };
}

/** The Storage page opens W135b's dialog with `?backup=1`. */
export function validateStorageSearch(search: Record<string, unknown>): { backup?: boolean } {
  return { backup: search.backup === "1" || search.backup === 1 || search.backup === true ? true : undefined };
}

/**
 * W131's banners. Settings › Otterflo Cloud shows every one that applies (and handles their
 * buttons itself, `onAction`); Storage, Plugins and Models show the ones marked "everywhere", to
 * server admins only, and their buttons go to Settings › Otterflo Cloud.
 */
export function CloudBanners({
  place,
  onAction,
}: {
  place: "cloud" | "storage" | "plugins" | "models";
  /** Handles a button on this page; false (or none) sends it to Settings › Otterflo Cloud. */
  onAction?: (action: BannerAction) => boolean;
}) {
  const navigate = useNavigate();
  const link = useQuery(cloudLinkQuery());
  const key = useQuery({ ...storageKeyQuery(), enabled: wantsStorageKey(link.data), retry: false });
  const data = link.data;
  if (!data) return null;
  const everywhere = place !== "cloud";
  if (everywhere && !data.canManage) return null;
  const banners = cloudBanners(data, data.canManage ? { key: key.data, keyMissing: key.isError && storageKeyMissing(key.error) } : null).filter((banner) => !everywhere || banner.everywhere);
  if (!banners.length) return null;

  const act = (action: BannerAction) => {
    if (action.kind !== "plan" && action.kind !== "update" && onAction?.(action)) return;
    switch (action.kind) {
      case "plan":
        // Hosted Otterflo: the plan is the workspace's own, on Settings › Billing.
        if (data.mode === "hosted") void navigate(at.settings("billing"));
        else window.open(data.links?.billing ?? "https://app.otterflo.com/account/billing", "_blank", "noopener");
        break;
      case "update":
        window.open(UPDATE_DOCS_URL, "_blank", "noopener");
        break;
      case "check":
        void link.refetch();
        break;
      case "backup":
        void navigate({ ...at.settings("otterflo-cloud/storage"), search: { backup: true } });
        break;
      case "link":
      case "paste":
        void navigate({ ...at.settings("otterflo-cloud"), search: { start: action.kind } });
        break;
    }
  };

  return (
    <div className="flex flex-col gap-2.5">
      {banners.map((banner) => (
        <BannerCard key={banner.id} banner={banner} onAction={act} />
      ))}
    </div>
  );
}
