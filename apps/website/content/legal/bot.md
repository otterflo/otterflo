# OtterfloBot

Last updated November 25, 2026

OtterfloBot reads a company's public website once, when someone from that company sets up an Otterflo workspace. It fills in the company's name, description and logo so they don't have to type them.

## When it visits

Only when a person signing up to Otterflo gives us their company's website, or we take it from their work email's domain. It never crawls the web, follows links to other sites or comes back on a schedule. A site's result is kept for a day, so several people from one company setting up at once cause a single visit.

## What it reads

At most:

- the home page;
- one About page linked from it on the same site, such as `/about` or `/company`;
- the web app manifest the home page links;
- up to 3 logo images.

It reads only HTML pages, images and that manifest. It never logs in, never sends or keeps cookies, never submits forms and never reads pages behind a sign-in.

## Limits

Each request times out after 5 seconds and reads at most 2 MB, with at most 3 redirects. A whole lookup stops after 20 seconds. It only fetches public web addresses over HTTP or HTTPS.

## How to recognize it

Its requests carry this User-Agent:

```
Mozilla/5.0 (compatible; OtterfloBot/1.0; +https://otterflo.com/bot) company lookup
```

## Blocking it

To stop OtterfloBot from reading your site, block requests whose User-Agent contains `OtterfloBot` at your server or firewall, or email support@otterflo.com with your domain and we will stop looking it up.

## Questions

Email support@otterflo.com.
