/*
 * The Lookups pages' REST answers (contracts/lookups.md, "REST for the Lookups pages") as the
 * pages show them, for tests, the dev gallery and the dev fixtures flag. Sample
 * people and workspaces only: Alex Morgan, Sam Taylor, Dana Brooks, Acme on acme.example.
 */
import type { Team } from "@/lib/api/types";
import type {
  Answerer,
  LookupAnswerers,
  LookupCategory,
  LookupCategoryPage,
  LookupListItem,
  LookupPlatform,
  LookupPrice,
  LookupRow,
  LookupsOverview,
  TeamLookupRow,
} from "../types";

export const ALEX = { userId: "0b6c7a43-2f4f-4d0e-9a51-1f0d6c1b7a01", name: "Alex Morgan" };
export const SAM = { userId: "4d2f0c8e-9c3b-45a8-8f2e-77d0b3f1e702", name: "Sam Taylor" };
export const DANA = { userId: "9e1a5b37-6d48-4c2f-b0e3-2a9c4f8d1303", name: "Dana Brooks" };

const PLATFORM_NAMES: Record<string, string> = {
  open_web: "The open web",
  google: "Google",
  google_trends: "Google Trends",
  google_images: "Google Images",
  youtube: "YouTube",
  instagram: "Instagram",
  tiktok: "TikTok",
  x: "X",
  facebook: "Facebook",
  linkedin: "LinkedIn",
  reddit: "Reddit",
  threads: "Threads",
  meta: "Meta",
  amazon: "Amazon",
  walmart: "Walmart",
  ebay: "eBay",
  etsy: "Etsy",
  target: "Target",
  aliexpress: "AliExpress",
  tiktok_shop: "TikTok Shop",
  shopify: "Shopify",
  app_store: "App Store",
  google_play: "Google Play",
  google_maps: "Google Maps",
  tripadvisor: "Tripadvisor",
  google_flights: "Google Flights",
  google_hotels: "Google Hotels",
  booking: "Booking.com",
  airbnb: "Airbnb",
  vrbo: "Vrbo",
  yahoo_finance: "Yahoo Finance",
  sec: "SEC EDGAR",
  polymarket: "Polymarket",
  crypto: "Crypto markets",
  congress: "Congress",
  news: "News sites",
  indeed: "Indeed",
  upwork: "Upwork",
  careers: "Careers pages",
  google_patents: "Google Patents",
  law: "US law",
  clinical: "Clinical trials",
  company_sites: "Company websites",
};

export const platform = (id: string): LookupPlatform => ({ id, name: PLATFORM_NAMES[id] ?? id, logo: id });

const call = (micros: number, fromMicros = micros): LookupPrice => ({ unit: "call", micros, fromMicros, missesCharged: false });
const per10 = (micros: number): LookupPrice => ({ unit: "results", micros, fromMicros: micros, per: 10, unitsFrom: "limit", missesCharged: false });
const C = 2_000;

const SOCIAL8 = ["instagram", "tiktok", "facebook", "x", "linkedin", "youtube", "reddit", "threads"];
const STORES7 = ["amazon", "walmart", "ebay", "etsy", "target", "aliexpress", "tiktok_shop"];

interface Entry {
  id: string;
  category: string;
  title: string;
  summary: string;
  platforms: string[];
  /** 1: answered today; 2, 3: once their supplier is there; 0: no supplier. */
  wave: 0 | 1 | 2 | 3;
  price: LookupPrice;
}

const e = (id: string, category: string, title: string, summary: string, platforms: string[], wave: Entry["wave"], price: LookupPrice): Entry => ({
  id,
  category,
  title,
  summary,
  platforms,
  wave,
  price,
});

/** The 64 lookups of contracts/lookups.md, "The lookups", in catalog order. */
export const ENTRIES: Entry[] = [
  e("web_search", "search_seo", "Search the web", "Top web results for a query", ["google", "open_web"], 1, call(10_000)),
  e("web_fetch", "search_seo", "Read a web page", "A page as clean text", ["open_web"], 1, call(5_000)),
  e("search_results", "search_seo", "Check search results", "Google results with AI Overview, or Bing and YouTube", ["google", "youtube", "open_web"], 2, call(1_000)),
  e("keyword_research", "search_seo", "Research keywords", "Search volume, difficulty and ideas", ["google"], 2, call(3_000)),
  e("domain_seo", "search_seo", "Check a site's SEO", "Ranked keywords, top pages and backlinks", ["google", "open_web"], 2, call(4_000)),
  e("site_crawl", "search_seo", "Read a whole site", "Every page on a site, or its address map", ["open_web"], 1, { unit: "call", micros: C, fromMicros: C, missesCharged: false, variants: [{ when: { mode: "pages" }, unit: "page", micros: C, fromMicros: C, unitsFrom: "maxPages" }] }),
  e("web_answer", "search_seo", "Answer from the web", "A direct answer with its sources", ["open_web"], 1, { unit: "call", micros: 100 * C, fromMicros: 10 * C, missesCharged: false }),
  e("search_trends", "search_seo", "Check search trends", "Interest over time and by region", ["google_trends"], 2, call(2_000)),
  e("ai_visibility", "search_seo", "Check AI visibility", "Which brands AI answers mention", ["open_web"], 2, call(5_000)),
  e("site_audit", "search_seo", "Audit a site", "What holds a site back in search, page by page", ["open_web"], 2, { unit: "page", micros: 150, fromMicros: 150, unitsFrom: "maxPages", missesCharged: false }),
  e("page_check", "search_seo", "Check a page", "Speed, accessibility and SEO scores, and what to fix", ["open_web"], 2, call(5_000)),
  e("seo_gaps", "search_seo", "Find SEO gaps", "Keywords and links a competitor has and you don't", ["google", "open_web"], 2, call(44_640, 12_000)),
  e("rank_check", "search_seo", "Check rankings", "Where a site ranks on Google for a list of keywords", ["google"], 2, { unit: "keyword", micros: 4_000, fromMicros: 390, unitsFrom: "keywords", missesCharged: false }),
  e("ai_answer", "search_seo", "Ask an AI assistant", "What an AI assistant answers, and whom it names and cites", ["open_web"], 2, call(2_000)),
  e("business_listing", "search_seo", "Check a business listing", "A business on Google Maps: its profile, posts and questions", ["google_maps"], 2, call(5_400)),
  e("local_rankings", "search_seo", "Check local rankings", "Where a business ranks on Google Maps across an area", ["google_maps"], 2, call(23_400)),
  e("image_search", "search_seo", "Find images", "Images from Google and stock libraries", ["google_images"], 2, call(1_000)),

  e("social_profile", "social", "Look up a profile", "Bio, followers and public contact info", SOCIAL8, 2, call(1_000)),
  e("social_posts", "social", "Read a profile's posts", "Recent posts with likes, comments and views", SOCIAL8, 2, call(1_000)),
  e("social_post", "social", "Read a post", "One post with its stats and comments", SOCIAL8, 2, call(1_000)),
  e("video_transcript", "social", "Get a video's transcript", "What a video says, as text", ["youtube", "tiktok", "instagram", "x", "facebook"], 2, call(2_000)),
  e("social_search", "social", "Search social posts", "Posts by keyword or hashtag", SOCIAL8, 2, call(1_000)),
  e("ad_library", "social", "Look up ads", "The ads a brand is running now", ["meta", "tiktok", "linkedin", "google"], 2, call(3_000)),
  e("social_trends", "social", "Check social trends", "Trending hashtags, sounds and topics", ["tiktok", "x", "instagram", "youtube", "reddit"], 2, call(1_000)),
  e("social_followers", "social", "List followers", "Who follows a profile, or whom it follows", ["instagram", "tiktok", "x"], 2, call(2_000)),
  e("post_engagers", "social", "See who engaged with a post", "The people who liked, reacted to or reposted a post", ["linkedin", "instagram", "x"], 2, { ...call(10_000, 330), usualMicros: 2_500 }),
  e("creator_search", "social", "Find creators", "Creators by topic, size, place and audience", ["instagram", "tiktok", "youtube"], 2, { unit: "results", micros: 7_000, fromMicros: 7_000, unitsFrom: "limit", missesCharged: false }),
  e("brand_mentions", "social", "Find brand mentions", "Who is talking about a brand, across networks", ["x", "reddit", "youtube", "tiktok", "instagram", "linkedin", "threads"], 2, { ...call(20_250, 250), usualMicros: 8_400 }),

  e("company_lookup", "lead_gen", "Look up a company", "A company's details, logo and brand colors", ["linkedin", "google_maps", "company_sites"], 1, call(10 * C)),
  e("person_lookup", "lead_gen", "Look up a person", "Role, work history and public profiles", ["linkedin", "x", "company_sites"], 1, { unit: "match", micros: 20 * C, fromMicros: 20 * C, missesCharged: false }),
  e("people_search", "lead_gen", "Find people", "People by role, company and location", ["linkedin"], 1, per10(10 * C)),
  e("email_find", "lead_gen", "Find an email", "A person's work email", ["company_sites"], 2, call(7_000)),
  e("email_verify", "lead_gen", "Verify an email", "Whether an address will deliver", ["company_sites"], 2, call(7_000)),
  e("phone_find", "lead_gen", "Find a phone number", "A person's direct or mobile number", ["linkedin", "company_sites"], 2, { unit: "match", micros: 84_000, fromMicros: 1_000, usualMicros: 37_400, missesCharged: false }),
  e("company_search", "lead_gen", "Find companies", "Companies matching a description or filters", ["linkedin", "company_sites"], 1, per10(2 * C)),
  e("local_leads", "lead_gen", "Find local businesses", "Businesses in an area, with phones, emails and socials", ["google_maps", "company_sites"], 2, { ...call(109_000, 3_250), usualMicros: 3_250 }),
  e("recent_funding", "lead_gen", "Find recently funded companies", "Startups that just raised money", ["news"], 2, { unit: "results", micros: 40_000, fromMicros: 40_000, unitsFrom: "limit", missesCharged: false }),
  e("hiring_companies", "lead_gen", "Find companies that are hiring", "Companies with open jobs for a role", ["linkedin", "careers"], 2, { unit: "results", micros: 1_000, fromMicros: 1_000, unitsFrom: "limit", missesCharged: false }),
  e("company_employees", "lead_gen", "List a company's people", "Who works at a company", ["linkedin"], 2, per10(8_400)),
  e("company_tech", "lead_gen", "Check a company's tech", "The software a company uses", ["company_sites"], 2, call(8_000)),

  e("news_search", "news", "Search the news", "Recent articles on a topic", ["news", "google"], 1, per10(C)),
  e("company_news", "news", "Get a company's news", "News about one company", ["news"], 1, { ...per10(5 * C), fromMicros: C, usualMicros: C }),

  e("product_search", "ecommerce", "Search a store", "Products for a query on a store", STORES7, 2, call(920, 750)),
  e("product_lookup", "ecommerce", "Look up a product", "Price, stock, seller and rating", STORES7, 2, call(920, 750)),
  e("product_reviews", "ecommerce", "Read product reviews", "Reviews of a product", ["amazon", "walmart", "ebay", "etsy", "target"], 2, call(1_500)),
  e("app_lookup", "ecommerce", "Look up an app", "An app store listing with reviews", ["app_store", "google_play"], 2, call(1_000)),
  e("store_catalog", "ecommerce", "List a store's products", "Everything a Shopify store sells", ["shopify"], 2, call(1_000)),

  e("flight_search", "travel", "Search flights", "Flights and prices on given dates", ["google_flights"], 2, { ...call(25_000, 850), usualMicros: 850 }),
  e("hotel_search", "travel", "Search hotels", "Hotels and prices for a place and dates", ["google_hotels", "booking"], 2, call(1_500)),
  e("place_search", "travel", "Find places", "Businesses near a place", ["google_maps"], 2, call(25_000, 140)),
  e("place_reviews", "travel", "Read place reviews", "Reviews from Google Maps or Tripadvisor", ["google_maps", "tripadvisor"], 2, call(1_000)),
  e("rental_search", "travel", "Search rentals", "Airbnb and Vrbo listings", ["airbnb", "vrbo"], 2, call(2_000)),

  e("stock_quote", "finance", "Get stock quotes", "Price, market cap and key stats", ["yahoo_finance"], 2, call(330)),
  e("company_filings", "finance", "Get SEC filings", "A public company's filings", ["sec"], 2, call(580)),
  e("stock_history", "finance", "Get price history", "Daily prices over a date range", ["yahoo_finance"], 3, call(1_000)),
  e("crypto_price", "finance", "Get crypto prices", "Prices and market data", ["crypto"], 2, call(1_000)),
  e("prediction_odds", "finance", "Check prediction markets", "Odds on an event", ["polymarket"], 2, call(1_000)),
  e("congress_trades", "finance", "Check Congress trades", "Trades disclosed by members of Congress", ["congress"], 2, call(1_000)),

  e("job_search", "jobs", "Search jobs", "Openings by role and location", ["linkedin", "indeed", "google"], 2, call(450)),
  e("company_jobs", "jobs", "List a company's jobs", "Every open role at one company", ["careers"], 2, call(1_000)),
  e("freelance_jobs", "jobs", "Search freelance jobs", "Upwork postings by skill", ["upwork"], 2, call(1_000)),

  e("patent_search", "government", "Search patents", "Patents by topic, inventor or company", ["google_patents"], 2, call(2_000)),
  e("laws_and_regulations", "government", "Search laws and regulations", "US statutes, regulations and court rules", ["law"], 0, call(2_000)),
  e("clinical_trials", "government", "Search clinical trials", "Trials by condition or sponsor", ["clinical"], 3, call(2_000)),
];

const CATEGORY_META: Array<Pick<LookupCategory, "id" | "title" | "icon" | "platformsNote">> = [
  { id: "search_seo", title: "Search & SEO", icon: "SearchArea01Icon", platformsNote: "and the open web" },
  { id: "social", title: "Social media", icon: "BubbleChatIcon", platformsNote: "" },
  { id: "lead_gen", title: "Lead gen", icon: "UserAdd01Icon", platformsNote: "and company websites" },
  { id: "news", title: "News", icon: "News01Icon", platformsNote: "and news sites" },
  { id: "ecommerce", title: "E-commerce", icon: "ShoppingBag01Icon", platformsNote: "" },
  { id: "travel", title: "Travel", icon: "AirplaneTakeOff01Icon", platformsNote: "" },
  { id: "finance", title: "Finance", icon: "ChartLineData01Icon", platformsNote: "and stock markets" },
  { id: "jobs", title: "Job data", icon: "Briefcase01Icon", platformsNote: "and careers pages" },
  { id: "government", title: "Government data", icon: "BankIcon", platformsNote: "and US public records" },
];

/** Generic platforms a category's note already names: they aren't drawn as logos. */
const NOTED = new Set(["open_web", "company_sites", "news", "careers", "law", "clinical"]);

/** This month's numbers per category. */
const MONTH: Record<string, { cents: number; calls: number }> = {
  search_seo: { cents: 731.0022, calls: 2104 },
  social: { cents: 38.12, calls: 96 },
  lead_gen: { cents: 307.4, calls: 1022 },
  news: { cents: 42.1, calls: 151 },
  ecommerce: { cents: 5.2, calls: 31 },
  travel: { cents: 6.4, calls: 12 },
  finance: { cents: 10.1, calls: 40 },
  jobs: { cents: 4.2, calls: 9 },
  government: { cents: 0, calls: 0 },
};

export const HOOTSUITE: Answerer = {
  accountId: "5c1e2d3f-4a5b-4c6d-8e7f-0a1b2c3d4e05",
  provider: "hootsuite",
  providerName: "Hootsuite",
  name: "Acme",
  owner: { kind: "workspace" },
  createdBy: DANA,
};

export const HUBSPOT: Answerer = {
  accountId: "6d2f3e4a-5b6c-4d7e-9f80-1b2c3d4e5f06",
  provider: "hubspot",
  providerName: "HubSpot",
  name: "Acme sales",
  handle: "acme.example",
  owner: { kind: "workspace" },
  createdBy: SAM,
};

export interface FixtureState {
  /** Lookups with a supplier: every one but these is "Coming soon". */
  available: (entry: Entry) => boolean;
  /** Lookups switched off at the workspace. */
  lookupsOff: Set<string>;
  categoriesOff: Map<string, { by: { userId: string; name: string }; at: string }>;
  answeredBy: Map<string, Answerer & { setBy: { userId: string; name: string } }>;
  teamsOff: Set<string>;
  monthlyCapCents: number | null;
  newTeamFoldersOn: boolean;
  canManage: boolean;
  backend: LookupsOverview["backend"];
}

/** Government data off by Alex, Search social posts answered by Hootsuite. */
export function mockState(): FixtureState {
  return {
    available: (entry) => entry.wave !== 0,
    lookupsOff: new Set(["ai_visibility", "company_tech", "social_search"]),
    categoriesOff: new Map([["government", { by: ALEX, at: "2026-12-10T15:20:00.000Z" }]]),
    answeredBy: new Map([["social_search", { ...HOOTSUITE, setBy: DANA }]]),
    teamsOff: new Set(),
    monthlyCapCents: 5000,
    newTeamFoldersOn: true,
    canManage: true,
    backend: { kind: "cloud", ready: true, reason: null, canLink: false },
  };
}

/** Today's build: only the lookups the first supplier answers are available. */
export function waveOneState(): FixtureState {
  return { ...mockState(), available: (entry) => entry.wave === 1, lookupsOff: new Set(), answeredBy: new Map(), categoriesOff: new Map() };
}

export const TEAMS: Array<{ teamId: string; name: string; calls: number; cents: number }> = [
  { teamId: "7e3a4b5c-6d7e-4f80-a192-2c3d4e5f6a07", name: "Engineering", calls: 18, cents: 7.1 },
  { teamId: "8f4b5c6d-7e8f-4091-b2a3-3d4e5f6a7b08", name: "Marketing", calls: 71, cents: 28.2 },
  { teamId: "90a5b6c7-8f90-41a2-83b4-4e5f6a7b8c09", name: "Studio", calls: 7, cents: 2.8 },
];

const TEAM_LOOKS: ReadonlyArray<Pick<Team, "key" | "icon" | "color">> = [
  { key: "ENG", icon: "code", color: "indigo" },
  { key: "MKT", icon: "megaphone", color: "magenta" },
  { key: "STU", icon: "design", color: "violet" },
];

/** The same team folders as the workspace's own list has them, which is where their icons come from. */
export const TEAM_FOLDERS: Team[] = TEAMS.map(({ teamId, name }, index) => ({
  id: teamId,
  name,
  ...TEAM_LOOKS[index]!,
  rootId: `root-${teamId}`,
  isGeneral: false,
  memberCount: 4,
  isMember: true,
}));

function categoryFor(state: FixtureState, meta: (typeof CATEGORY_META)[number]): LookupCategory {
  const entries = ENTRIES.filter((entry) => entry.category === meta.id);
  const available = entries.filter(state.available);
  const off = state.categoriesOff.get(meta.id) ?? null;
  const on = !off;
  const lookupsOn = available.filter((entry) => !state.lookupsOff.has(entry.id)).length;
  const platformIds = [...new Set(entries.flatMap((entry) => entry.platforms))].filter((id) => !NOTED.has(id));
  const month = MONTH[meta.id] ?? { cents: 0, calls: 0 };
  return {
    ...meta,
    platforms: platformIds.map(platform),
    on,
    offBy: off?.by ?? null,
    offAt: off?.at ?? null,
    lookups: entries.length,
    lookupsOn,
    available: available.length,
    fromMicros: available.length ? Math.min(...available.map((entry) => entry.price.fromMicros)) : null,
    monthCents: available.length ? month.cents : 0,
    monthCalls: available.length ? month.calls : 0,
    status: !on ? "off" : available.length && lookupsOn ? "active" : "coming_soon",
  };
}

export function overviewFrom(state: FixtureState): LookupsOverview {
  const categories = CATEGORY_META.map((meta) => categoryFor(state, meta));
  const spentCents = categories.reduce((sum, category) => sum + category.monthCents, 0);
  const calls = categories.reduce((sum, category) => sum + category.monthCalls, 0);
  return {
    backend: state.backend,
    month: "2026-12",
    resetsAt: "2027-01-01T00:00:00.000Z",
    cap: { monthlyCapCents: state.monthlyCapCents, spentCents, calls },
    newTeamFoldersOn: state.newTeamFoldersOn,
    canManage: state.canManage,
    categories,
    lookups: ENTRIES.map(
      (entry): LookupListItem => ({ id: entry.id, category: entry.category, title: entry.title, summary: entry.summary, on: !state.lookupsOff.has(entry.id), available: state.available(entry) }),
    ),
  };
}

export function categoryPageFrom(state: FixtureState, categoryId: string): LookupCategoryPage | null {
  const meta = CATEGORY_META.find((candidate) => candidate.id === categoryId);
  if (!meta) return null;
  const category = categoryFor(state, meta);
  const entries = ENTRIES.filter((entry) => entry.category === categoryId);
  const share = (index: number) => (category.monthCalls ? Math.round(category.monthCalls / (entries.length + index)) : 0);
  return {
    category: { ...category, platforms: [...new Set(entries.flatMap((entry) => entry.platforms))].map(platform) },
    teams: TEAMS.map(
      (team): TeamLookupRow => ({
        teamId: team.teamId,
        name: team.name,
        on: !state.teamsOff.has(team.teamId),
        monthCalls: category.monthCalls ? team.calls : 0,
        monthCents: category.monthCalls ? team.cents : 0,
      }),
    ),
    newTeamFoldersOn: state.newTeamFoldersOn,
    canManage: state.canManage,
    lookups: entries.map((entry, index): LookupRow => {
      const available = state.available(entry);
      const answered = state.answeredBy.get(entry.id) ?? null;
      return {
        id: entry.id,
        title: entry.title,
        summary: entry.summary,
        platforms: entry.platforms.map(platform),
        price: available ? entry.price : null,
        on: !state.lookupsOff.has(entry.id),
        available,
        reason: available ? null : "not_offered",
        answeredBy: answered
          ? { accountId: answered.accountId, provider: answered.provider, providerName: answered.providerName, name: answered.name, owner: answered.owner, setBy: answered.setBy }
          : null,
        monthCalls: available ? share(index) : 0,
        monthCents: 0,
      };
    }),
  };
}

export function answerersFor(lookupId: string): LookupAnswerers {
  if (["social_profile", "social_posts", "social_search"].includes(lookupId)) return { suggested: [HOOTSUITE], others: [HUBSPOT], connectProviders: [] };
  if (["company_lookup", "person_lookup", "people_search", "company_search"].includes(lookupId)) return { suggested: [HUBSPOT], others: [HOOTSUITE], connectProviders: ["salesforce"] };
  return { suggested: [], others: [HOOTSUITE, HUBSPOT], connectProviders: [] };
}

export const OVERVIEW: LookupsOverview = overviewFrom(mockState());
export const SOCIAL_PAGE: LookupCategoryPage = categoryPageFrom(mockState(), "social")!;
export const WAVE_ONE: LookupsOverview = overviewFrom(waveOneState());
