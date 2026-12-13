import type { TeamIconName } from "@otterflo/ui/components/first-light-team-icon";

// Folder icons are searchable by department, specialty, abbreviation and symbol.
type Choice = [name: TeamIconName, label: string, aliases: string];
type Group = { title: string; icons: Choice[] };

const groups: Group[] = [
  {
    title: "Teams",
    icons: [
      ["chart", "Sales", "revenue pipeline growth accounts leads crm graph"],
      ["megaphone", "Marketing", "ads advertising campaigns pr brand outreach promotion"],
      ["cube", "Product", "box roadmap pm management releases"],
      ["code", "Development", "engineering engineers dev software programming tech it web"],
      ["palette", "Design", "creative art studio ui ux graphics branding"],
      ["headset", "Support", "help desk service customer success care"],
      ["scales", "Legal", "law lawyers justice contracts compliance counsel"],
      ["bank", "Finance", "banking fintech accounting payroll money budget"],
      ["gear", "Operations", "ops admin settings processes workflows automation"],
      ["people", "HR", "human resources hiring recruitment talent staff culture"],
      ["shield", "Security", "safety cybersecurity protection risk trust"],
      ["database", "Data", "analytics statistics business intelligence bi storage insights"],
      ["flask", "Research", "science lab experiments testing chemistry biotech"],
      ["puzzle", "Partnerships", "partners integrations alliances collaboration"],
      ["target", "Strategy", "goals planning objectives okrs aim"],
      ["mail", "Communications", "email messaging inbox newsletter envelope"],
    ],
  },
  {
    title: "Growth & marketing",
    icons: [
      ["seo", "SEO", "search engine optimization organic rankings keywords visibility discovery technical backlinks traffic magnifier"],
      ["aeo", "AEO", "answer engine optimization ai answers search visibility citations generative discovery geo llm featured snippets"],
      ["gtm", "GTM", "go to market gotomarket launch commercialization revenue strategy activation distribution positioning rollout paper plane go-to-market"],
      ["paid-search", "Paid search", "ppc sem cpc paid acquisition media performance marketing ads advertising adwords bidding campaigns click cursor"],
      ["social-media", "Social media", "social networks community creators influencer sharing distribution organic channels instagram linkedin tiktok"],
      ["content", "Content", "editorial copywriting blog articles writing publishing content marketing copy writers strategy pen nib"],
      ["email-marketing", "Email marketing", "newsletter lifecycle drip campaigns crm retention nurture subscribers email automation messaging deliverability"],
      ["brand", "Brand", "branding identity brand strategy guidelines reputation awareness creative positioning seal"],
      ["growth", "Growth", "growth marketing experiments acquisition retention activation viral conversion optimization cro funnel analytics trends"],
      ["demand-generation", "Demand generation", "demandgen demand gen lead leads generation funnel campaigns pipeline account based marketing abm inbound mql acquisition"],
      ["events", "Events", "event marketing conferences sponsorship webinars field trade shows workshops meetups seminars experiential ticket"],
      ["product-marketing", "Product marketing", "pmm product launch positioning messaging packaging competitive intelligence releases adoption enablement"],
    ],
  },
  {
    title: "Engineering",
    icons: [
      ["frontend", "Frontend", "front end fe web ui client side interface browser javascript react css html engineering"],
      ["backend", "Backend", "back end be server side services infrastructure middleware microservices database engineering"],
      ["full-stack", "Full stack", "fullstack full stack layers web software application engineering development"],
      ["mobile", "Mobile", "apps native ios android smartphone tablet cross platform swift kotlin flutter engineering"],
      ["api", "API", "application programming interface apis endpoints graphql rest webhooks json services engineering"],
      ["platform", "Platform", "infrastructure infra idp paas systems internal foundations core architecture services engineering"],
      ["devops", "DevOps", "dev ops development operations cicd ci cd continuous integration deployment build release automation pipeline delivery engineering"],
      ["cloud", "Cloud", "cloud computing infrastructure hosting serverless containers aws azure gcp kubernetes engineering"],
      ["sre", "SRE", "site reliability engineering incidents uptime observability monitoring oncall on call alerts performance availability"],
      ["qa", "QA", "quality assurance control testing automation testers test software regression validation sdet engineering"],
      ["developer-tools", "Developer tools", "devtools dev tooling developer experience dx command line cli console terminal shell sdk productivity engineering"],
      ["integrations", "Integrations", "connectors plugins plug ins apps webhooks third party connections sync middleware automation extensions engineering"],
    ],
  },
  {
    title: "Revenue & success",
    icons: [
      ["sales-development", "Sales development", "sdr bdr prospecting leads leadgen lead generation outbound inbound business development pipeline funnel"],
      ["enterprise-sales", "Enterprise sales", "enterprise b2b large strategic accounts corporate key business organizations companies deals buildings"],
      ["account-management", "Account management", "account manager managers am kam accounts relationships crm client clients customers contacts rolodex address book"],
      ["customer-success", "Customer success", "customers client cs csm advocacy happiness adoption champions winning verified badge check checkmark"],
      ["onboarding", "Onboarding", "welcome activation implementation setup launch new users member join add invitation training"],
      ["rev-ops", "RevOps", "revenue operations rev ops revenueops sales salesops forecasting performance analytics reports pie chart"],
      ["sales-enablement", "Sales enablement", "training coaching playbooks playbook sales materials enablement learning demos academy resources"],
      ["solutions", "Solutions", "solution consulting consultants architects architecture solutions engineering presales pre technical services linking chain links"],
      ["channel-sales", "Channel sales", "channels distribution partners partner resellers reseller network referrals affiliates alliances indirect hierarchy org tree"],
      ["customer-experience", "Customer experience", "cx nps csat happiness satisfaction service feedback voice customer sentiment reviews smile"],
      ["retention", "Retention", "renewals churn repeat winback loyalty customers renew subscriptions recurring refresh cycle"],
      ["field-sales", "Field sales", "territory territories outside sales regional representatives local route on site travel visits location map"],
    ],
  },
  {
    title: "AI & data",
    icons: [
      ["ai", "AI", "artificial intelligence genai generative llm ai models chip"],
      ["ml", "Machine learning", "ml learning models neural network training"],
      ["data-science", "Data science", "ds statistics model prediction probability"],
      ["data-engineering", "Data engineering", "etl pipelines data warehouse lake ingestion"],
      ["analytics", "Analytics", "reporting metrics product analytics pie"],
      ["bi", "Business intelligence", "bi dashboards kpi reporting"],
      ["ai-agents", "AI agents", "bots assistants automation agentic otter"],
      ["automation", "Automation", "workflows flows rpa robotic process routing"],
      ["governance", "Data governance", "data management quality stewardship policies catalog"],
      ["mlops", "MLOps", "ml operations ai model deployment monitoring"],
      ["visualization", "Data visualization", "charts dashboards viz visualisation graph trends"], // spelling: allow (search words people type)
      ["experimentation", "Experimentation", "ab a/b split experiments tests conversion optimization cro"],
    ],
  },
  {
    title: "Product & creative",
    icons: [
      ["product-ops", "Product ops", "product operations productops planning roadmap program management prioritization sprint delivery kanban board"],
      ["user-research", "User research", "uxr ux users insights user interviews discovery usability feedback studies testing persona"],
      ["ux", "UX", "user experience interaction design usability journey journeys flows touch gesture"],
      ["ui", "UI", "user interface visual layout design interfaces screens components dashboard"],
      ["design-systems", "Design systems", "designsystem tokens components library libraries ui shapes patterns standards kit"],
      ["prototyping", "Prototyping", "prototype flow demo wireframes wireframing connections connectors links interaction flowchart nodes"],
      ["illustration", "Illustration", "illustrator drawing illustration artwork vector pen nib graphics art creative"],
      ["motion", "Motion", "animation motion graphics video effects production animate vfx speed play"],
      ["copywriting", "Copywriting", "copy writers writing editorial content messaging words text ux drafting editing pencil"],
      ["localization", "Localization", "l10n i18n internationalization translation translators languages regional local international multilingual"],
      ["accessibility", "Accessibility", "a11y inclusive access usability wcag inclusion assistive human accessibility"],
      ["web-design", "Web design", "website site landing pages webdesign webflow digital sites creative cursor"],
    ],
  },
  {
    title: "Finance & people",
    icons: [
      ["accounting", "Accounting", "accountant accounts receivable payable ledger bookkeeping balance sheet calculator ap ar gl"],
      ["payroll", "Payroll", "pay compensation wages salary salaries deposits paychecks payslips money cash"],
      ["fpa", "FP&A", "fp a financial planning and analysis forecasting budgets budgeting profit costs revenue finance pie reports"],
      ["treasury", "Treasury", "bank banking treasury management cash reserves liquidity investment investments investor assets safe vault"],
      ["billing", "Billing", "invoices invoicing payments invoice payment subscriptions collection collections fees expenses receipt"],
      ["tax", "Tax", "taxes taxation tax returns filing irs vat gst sales percent"],
      ["recruiting", "Recruiting", "talent acquisition recruitment hiring recruiter candidates interviews sourcing jobs staffing"],
      ["people-ops", "People ops", "human resources employee engagement hr operations culture personnel experience staff id badge"],
      ["learning", "Learning", "l d learning and development training coaching talent education courses workshops books instruction"],
      ["benefits", "Benefits", "wellbeing perks rewards wellness insurance benefits compensation gifts recognition"],
      ["workplace", "Workplace", "office workspaces desk hybrid remote administration workplace services"],
      ["leadership", "Leadership", "executive c suite ceo founders management board directors leadership chief strategy executives crown"],
    ],
  },
  {
    title: "Operations & risk",
    icons: [
      ["procurement", "Procurement", "purchasing purchases buying buyers sourcing vendors supplier management orders requisitions cart"],
      ["supply-chain", "Supply chain", "supplychain scm suppliers sourcing distribution planning network logistics link chain"],
      ["inventory", "Inventory", "stock stockroom warehouse boxes goods parts materials tracking control sku"],
      ["fulfillment", "Fulfillment", "fulfilment order packing pick pack shipping shipments delivery dispatch distribution returns package parcel"], // spelling: allow (search words people type)
      ["quality-control", "Quality control", "quality assurance qc qa inspection validation certification standards testing production seal"],
      ["facilities", "Facilities", "facility site sites property premises building maintenance warehouse plant services management"],
      ["it", "IT", "information technology helpdesk help desk systems administrator hardware networks computers devices infrastructure"],
      ["compliance", "Compliance", "governance regulatory regulations certification grc controls policies requirements checklist"],
      ["privacy", "Privacy", "private confidentiality data protection consent dpo gdpr trust personal information"],
      ["audit", "Audit", "auditing auditor records inspection verification internal external review diligence assurance"],
      ["risk", "Risk", "risk management mitigation insurance incidents assessment enterprise safety prevention grc alert warning"],
      ["contracts", "Contracts", "legal agreements contract management commercial procurement nda signatures documents signing"],
    ],
  },
  {
    title: "Industries",
    icons: [
      ["medical", "Healthcare", "health care medicine hospital clinic doctors pharmacy"],
      ["bag", "Retail", "ecommerce commerce shops shopping store marketplace fashion"],
      ["cap", "Education", "school university college learning training teaching"],
      ["factory", "Manufacturing", "industrial supply assembly"],
      ["hardhat", "Construction", "hard hat contractors builders architecture"],
      ["building", "Real estate", "realty property housing rentals offices"],
      ["cloche", "Hospitality", "hotels restaurants food dining catering"],
      ["plane", "Travel", "tourism flights airlines aviation"],
      ["heart", "Nonprofits", "charity nonprofit donations foundation community"],
      ["truck", "Logistics", "delivery shipping freight transport warehouse fulfillment"],
      ["sprout", "Agriculture", "farming garden plants crops seedling"],
      ["video", "Media", "movies film entertainment streaming tv"],
    ],
  },
  {
    title: "More",
    icons: [
      ["star", "Star", "favorites featured important"],
      ["flag", "Flag", "milestones priority"],
      ["calendar", "Calendar", "events schedule dates time"],
      ["camera", "Camera", "photography photos"],
      ["pin", "Pin", "location maps places"],
      ["bolt", "Bolt", "electric energy power lightning"],
      ["leaf", "Leaf", "nature environment sustainability green"],
      ["book", "Book", "documents docs reading library knowledge publishing"],
      ["folder", "Folder", "files projects archive"],
      ["rocket", "Rocket", "launch startup space"],
      ["bulb", "Light bulb", "ideas innovation inspiration"],
      ["chat", "Chat", "discussions conversations comments"],
      ["bell", "Bell", "notifications reminders alerts"],
      ["bookmark", "Bookmark", "saved links references"],
      ["briefcase", "Briefcase", "work consulting business clients services"],
      ["globe", "Globe", "global world international internet"],
      ["home", "Home", "general house main headquarters"],
      ["image", "Image", "pictures assets gallery"],
      ["key", "Key", "access credentials"],
      ["lock", "Lock", "private confidential privacy"],
      ["music", "Music", "sound audio podcast"],
      ["tag", "Tag", "labels pricing"],
      ["trophy", "Trophy", "awards sports achievements"],
      ["wrench", "Wrench", "tools maintenance repairs facilities"],
    ],
  },
];

function normalize(text: string) {
  return text.toLowerCase().replace(/[-_.&/]+/g, " ").trim().replace(/\s+/g, " ");
}

const index = groups.map(({ title, icons }) => ({
  title,
  entries: icons.map((icon) => {
    const [name, label, aliases] = icon;
    const words = normalize(name + " " + label + " " + aliases).split(" ");
    words.push(normalize(label).replaceAll(" ", ""));
    return { icon, words };
  }),
}));

export function searchFolderIcons(query: string): Group[] {
  const normalized = normalize(query);
  if (!normalized) return groups;
  const terms = normalized.split(" ");
  const result: Group[] = [];
  for (const { title, entries } of index) {
    const icons = entries.filter(({ words }) =>
      terms.every((term) => words.some((word) => word.startsWith(term))),
    ).map(({ icon }) => icon);
    if (icons.length) result.push({ title, icons });
  }
  // A named specialty like UI or IT should appear ahead of broader suggestions.
  const exact = (icon: Choice) => normalize(icon[1]) === normalized || normalize(icon[0]) === normalized;
  const best = result.find((group) => group.icons.some(exact));
  if (best) {
    best.icons.sort((a, b) => Number(exact(b)) - Number(exact(a)));
    return [best, ...result.filter((group) => group !== best)];
  }
  return result;
}
