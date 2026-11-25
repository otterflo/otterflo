import { useMemo } from "react";
import { renderBinding } from "@otterflo/design";
import type { DesignApi } from "../extensions";
import { useDesignData } from "./api";
import { replaceBoundContent } from "./bound-html";

/*
 * Live values on the canvas (W108): each bound element shows `renderBinding(binding, result)`
 * for the person looking, or for the person they preview as. A placeholder shows while the
 * results load, and masked values come with the "Hidden for you" chip. What is saved never
 * changes: the file holds the query, not the values.
 *
 * The swap works on the canvas's sanitized HTML as text, so nothing else in it is touched (the
 * canvas may already have put blob: URLs in for assets, which sanitizing again would drop).
 * renderBinding's own HTML escapes every value and fits what an artboard may hold.
 */
export function useLiveTransform(api: DesignApi): ((artboard: string, html: string) => string) | null {
  const bindings = api.design.manifest.bindings;
  const data = useDesignData(api.design.nodeId, bindings ?? {});
  const results = data.data?.results;
  return useMemo(() => {
    if (!bindings || Object.keys(bindings).length === 0) return null;
    const byId = new Map((results ?? []).map((result) => [result.id, result]));
    // The canvas asks on every render; the same HTML draws the same values until the results change.
    const drawn = new Map<string, string>();
    return (_artboard: string, html: string) => {
      if (!html.includes("data-bind")) return html;
      const cached = drawn.get(html);
      if (cached !== undefined) return cached;
      const out = replaceBoundContent(html, (bind) => {
        const binding = bindings[bind];
        return binding ? renderBinding(binding, byId.get(bind) ?? null) : null;
      });
      if (drawn.size > 200) drawn.clear();
      drawn.set(html, out);
      return out;
    };
  }, [bindings, results]);
}
