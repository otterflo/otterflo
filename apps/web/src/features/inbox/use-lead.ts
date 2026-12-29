import { useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { useOpenItem } from "@/shell/use-open-item";
import type { InboxLead } from "./rows";

/** Goes where an item came from or leads. A chat opens beside the page, everything else has its own. */
export function useLead(): (lead: InboxLead) => void {
  const opener = useOpenItem();
  const navigate = useNavigate();
  return useCallback((lead) => ("item" in lead ? opener.open(lead.item) : void navigate({ ...lead.target, search: lead.search ?? {} })), [opener, navigate]);
}
