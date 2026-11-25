# Website

The public site at otterflo.com: the landing page, the Terms of Service, the Privacy Policy and the OtterfloBot page. Next.js (App Router) with Tailwind v4; every page is static.

The design is the Paper file "Otterflo — Design", page "Website": L01 (1440) and L02 (390) for the landing page, L03 and L03b for the legal pages. `docs/development.md`, "Website (`apps/website`)", explains the layout, the switches in `src/lib/site.ts` and how it runs in Docker.

```
pnpm --filter @otterflo/website dev
pnpm --filter @otterflo/website check-types
pnpm --filter @otterflo/website build
```

`dev` serves it at http://localhost:4305. In Docker it is at http://otterflo.localhost:4300 (`make up`, or `make website`).
