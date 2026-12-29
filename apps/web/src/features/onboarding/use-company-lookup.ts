import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { isApiError } from "@/lib/http/errors";
import { failureText } from "@/lib/http/failure-text";
import { lookupQuery, onboardingApi, onboardingKeys } from "./api";
import { findingsFromLookup } from "./company";
import type { CompanyDraft } from "./draft";
import { addressKind, emailDomain, websiteDomain, websiteProblem } from "./email";
import { beginsByItself, fieldIssue, readingMissed, readingStarted, type AskedWebsite } from "./lookup";
import type { Finding, Lookup } from "./types";

const NOTHING: readonly Finding[] = [];

export interface CompanyLookup {
  lookup: Lookup | null;
  /** What it found: nothing while it runs, or while the person does without it. */
  findings: readonly Finding[];
  /** It is done, and what it found can be used. */
  ready: boolean;
  /** It isn't done yet: for somebody who does without it there is nothing to wait for. */
  reading: Lookup | null;
  /** The website in the field: as it was typed, else the one that is read. */
  site: string;
  /** What is in the field isn't what was read. */
  unread: boolean;
  /** It was tried just now, and its reading couldn't start. */
  missed: boolean;
  /** On its way to the server. */
  starting: boolean;
  /** Why what was typed isn't a website, or can't be read now. */
  issue: string | null;
  type(value: string): void;
  /** Reads what is in the field, unless it was read already. */
  read(): void;
  /** What was wrong with the field doesn't matter anymore. */
  dismiss(): void;
}

/**
 * The reading of a company's website: the lookup this page started, or the one the server knows of
 * from signing up. Without either it starts one with the domain of the person's own address, once.
 */
export function useCompanyLookup({
  on,
  known,
  verified,
  email,
  draft,
  change,
}: {
  /** The company isn't made yet. After that its website stays as it is. */
  on: boolean;
  known: Lookup | null;
  verified: boolean;
  /** The person's own address, to begin with its domain. Null for a company that needn't be at it. */
  email: string | null;
  draft: CompanyDraft;
  change: (change: Partial<CompanyDraft> | ((draft: CompanyDraft) => Partial<CompanyDraft>)) => void;
}): CompanyLookup {
  const queryClient = useQueryClient();
  const [starting, setStarting] = useState(false);
  const [issue, setIssue] = useState<string | null>(null);
  const [missed, setMissed] = useState<string | null>(null);

  const lookupId = draft.lookupId ?? known?.id ?? null;
  const polled = useQuery(lookupQuery(on ? lookupId : null, { verified }));
  const lookup = polled.data?.id === lookupId ? polled.data : known?.id === lookupId ? known : null;
  // One that was started here and is gone since: back to what the server knows.
  const gone = on && draft.lookupId !== null && isApiError(polled.error, "not_found");
  useEffect(() => {
    if (gone) change({ lookupId: null });
  }, [gone, change]);

  const ready = lookup?.status === "done" && !lookup.held && lookup.findings !== null;
  const waiting = lookup?.status === "running" || (lookup?.status === "done" && !ready && verified);
  const found = useMemo(() => findingsFromLookup(lookup?.findings ?? null), [lookup?.findings]);
  const domain = lookup && lookup.status !== "needs_website" ? (lookup.domain ?? "") : "";
  const site = draft.website ?? (draft.blank ? "" : domain);
  const unread = draft.website !== null && draft.website.trim() !== "" && websiteDomain(draft.website) !== domain;
  const ownDomain = email && addressKind(email) === "work" ? emailDomain(email) : null;

  async function start(asked: AskedWebsite): Promise<void> {
    setStarting(true);
    setIssue(null);
    setMissed(null);
    try {
      const started = await onboardingApi.startLookup(asked.byThem ? { website: asked.website } : {});
      queryClient.setQueryData(onboardingKeys.lookup(started.id), started);
      change((last) => readingStarted(draft, last, asked, started.id, found));
    } catch (error) {
      setIssue(failureText(error, "Couldn't read that site."));
      setMissed(asked.website);
      if (!ready) change((last) => readingMissed(last, asked));
    } finally {
      setStarting(false);
    }
  }

  // Signed in without a lookup: with Google, or on another day.
  const begun = useRef(false);
  const [tried, setTried] = useState(false);
  const begin = on && !tried && !lookupId && beginsByItself(draft, ownDomain) ? ownDomain : null;
  useEffect(() => {
    if (!begin || begun.current) return;
    begun.current = true;
    void start({ website: begin, byThem: false }).finally(() => setTried(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page opens
  }, [begin]);

  return {
    lookup,
    findings: draft.blank ? NOTHING : found,
    ready,
    reading: waiting && !draft.blank ? lookup : null,
    site,
    unread,
    missed: unread && missed !== null && websiteDomain(site) === missed,
    starting: starting || begin !== null,
    issue: fieldIssue(issue, draft),
    type: (value) => {
      setIssue(null);
      change({ website: value === (draft.blank ? "" : domain) ? null : value });
    },
    read: () => {
      if (starting) return;
      const wrong = websiteProblem(site);
      if (wrong) return setIssue(wrong);
      const typed = websiteDomain(site)!;
      if (typed !== domain || lookup?.status === "failed") void start({ website: typed, byThem: true });
      // It was read already: back to what it said.
      else change({ website: null, blank: false });
    },
    dismiss: () => setIssue(null),
  };
}
