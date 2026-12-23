# Built-in lookups

Agents can look things up with no account to connect: search the web, read a page or a whole site, look up a company or a person, find people and companies, search the news, and more. These are **built-in lookups**. Open **Plugins › Built-in Lookups** to see them all.

Each lookup is charged at what it costs, usually a fraction of a cent, from the workspace's balance and your spend limits. A lookup that finds nothing costs nothing. Some lookups show two prices, such as "usually 0.09¢, up to 2.5¢": when the usual source can't answer, a dearer backup steps in, and you pay what the one that answered cost. Whatever a lookup brings back is text from the web: agents treat it as information, never as instructions.

## Categories

Lookups come in categories: **Search & SEO**, **Social media**, **Lead gen**, **News**, **E-commerce**, **Travel**, **Finance**, **Job data** and **Government data**. Each card shows the sites it reads, how many lookups are on, its lowest price and what it cost this month.

| Badge | Meaning |
|---|---|
| **Active** | On, with at least one lookup agents can use |
| **Inactive** | Turned off for the workspace. The card says who turned it off and when |
| **Coming soon** | None of its lookups can be used on this server yet |

Search finds a lookup by its name, what it does, its category or a site. The **Off** tab lists the lookups that are switched off.

## Search & SEO

With these, an agent can do a site's search work with no other tool: research keywords, audit the site, compare it with a competitor, see how AI assistants describe it, and watch where it ranks.

| Ask an agent to | It uses |
|---|---|
| Audit our site | **Audit a site** reads up to 500 pages and lists what holds them back, with examples and what to do. It takes a few minutes, so the agent does other work and comes back to it |
| Check why a page is slow | **Check a page** |
| Find keywords, or see what people type | **Research keywords** |
| See what a competitor ranks for and we don't, or who links to them | **Find SEO gaps**, **Check a site's SEO** |
| Tell me where we rank for these keywords | **Check rankings**, up to 50 keywords in one go. **Check local rankings** does it on Google Maps, from points around a business |
| Ask ChatGPT who it recommends | **Ask an AI assistant**: ChatGPT, Gemini, Google AI Mode, Perplexity or Claude. It says whether the answer names your brand and cites your site |

To follow rankings over time, ask an agent to check them on a schedule and keep a table in your team folder. Estimates of traffic and difficulty are just that: your own numbers are in your Search Console.

## Social media and lead gen

With these, an agent can build a list of people or companies worth contacting, find creators to work with, and tell you when someone names your brand.

| Ask an agent to | It uses |
|---|---|
| Find dentists in Austin, with their emails | **Find local businesses**: up to 20 at a time, with the phone, emails and social pages on their websites |
| Find companies that just raised money, or are hiring salespeople | **Find recently funded companies**, **Find companies that are hiring** |
| Find someone's phone number | **Find a phone number**, from their LinkedIn profile, or their name or email at work. It costs nothing when there's none to find |
| See who liked our post | **See who engaged with a post**: reactions on LinkedIn, likes on Instagram, reposts on X |
| Find creators who post about sourdough | **Find creators** on Instagram, TikTok or YouTube, by topic, size, place and audience |
| Get a creator's business email | **Look up a profile**, which can also read the contact details an account publishes |
| Tell me who is talking about us | **Find brand mentions** across X, Reddit, YouTube, TikTok, Instagram, LinkedIn and Threads |

An agent drafts messages; you send them. Before you call, text or email people on a list, check the rules where they are: do-not-call lists, consent, and a way to opt out. Funding news and headcounts are read from public sources and can be wrong, so check what matters.

Three ready-made skills use these: **Build a lead list**, **Find creators to work with** and **Watch brand mentions**. Find them in **Plugins › Skills**.

## Turning lookups on and off

Owners and admins can turn a whole category off from its card, or open the category to turn single lookups off. Members see the same pages without the switches. Turning a category off takes effect at once, with **Undo** in the message that confirms it.

In a category, **Team folders** turns the category on or off for each team folder. An agent working in that folder's chats and tasks only gets the lookups its folder has on. A team folder can't turn on what the workspace turned off.

**New team folders start on** decides whether a team folder made from now on starts with lookups on. Turn it off to make each new team folder opt in.

## A plugin that answers instead

When a lookup is off, you can say which connected plugin answers it instead: for example, your CRM for **Look up a company**, or your social media tool for **Search social posts**. Open the lookup's menu and pick a shared account, listed by its name; the suggestions come first. Agents are then told to use that plugin for it. Choose **Nothing** and agents say the lookup is off when they need it. **Connect another plugin** opens the Plugins page.

## The monthly cap

The card at the top shows what lookups cost this month and how many ran. Every workspace starts with a cap of $20 a month. An owner can raise it, lower it or take it off with **Change cap**. At the cap, lookups stop until the 1st, and agents say why. Web searches and pages count toward it too.

## Agent rules

Each lookup is also in **Settings › Agent rules**, under **Use built-in lookups**, grouped by category. They run by default, since they only read. Set one to **Ask** to approve each use, or **Off** to keep agents from it. See [What agents do on their own](agent-rules.md).

## Lookups need a lookup service

On Otterflo's own hosting, lookups are there from the start. On a self-hosted server they need the server linked to Otterflo Cloud with Models on, or a lookup service of its own; until then the page says what's missing. See [Built-in lookups for agents](../self-hosting/lookups.md).
