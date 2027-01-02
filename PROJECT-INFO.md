# Linkly — Project Info Sheet

> Concise technical reference for Linkly: scope, stack, architecture, feature inventory, metrics, and engineering practices.

---

## 1. Project identity

| Field | Value |
|---|---|
| Name | **Linkly — Link Management & Analytics Platform** |
| Type | Full-stack web application + public REST API |
| Author | ABu |
| Live site | https://linkly-link.vercel.app |
| Live demo | https://linkly-link.vercel.app/dashboard.html?demo=1 (also `/demo`) |
| API reference | https://linkly-link.vercel.app/api.html · OpenAPI: `/openapi.json` |
| Source | https://github.com/abustark/linkly |
| License | MIT |
| Status | **Feature-complete (maintenance mode)** — production-deployed on Vercel (2027) |

**Project scope note:** For a solo full-stack link-management platform with zero frontend frameworks, Linkly's planned scope is complete — core shortening, analytics, abuse controls, multi-feature link workflows (smart routing, A/B variants, password gates, bio pages, webhooks, custom domains, workspaces), public REST API v1, live browser demo, PWA support, translucent glass UI, and automated tests/CI are all shipped. Future work is limited to maintenance, dependency updates, and targeted fixes.

**One-liners:**
- *Short:* Link management and analytics platform with a public REST API and live demo.
- *Summary:* Linkly is a link management platform built on Node.js/Express and MongoDB with Firebase Google sign-in, branded short links, privacy-conscious analytics, QR codes, and a documented REST API.
- *Overview:* Linkly turns long URLs into branded short links and tracks how they perform. Users sign in with Google, create links with optional aliases, expiry, passwords, click limits, smart routing, or A/B variants, and manage everything — search, sort, tags, notes, pinning, bulk actions, 30-day trends, traffic breakdowns, unique visitors, QR codes, CSV/JSON export, bio pages, webhooks, custom domains, and shared workspaces — from a responsive dashboard. A public REST API with scoped, revocable, hashed keys automates the same workflows, and a no-sign-in demo renders a seeded workspace entirely in the browser.

---

## 2. Tech stack & exact versions

| Category | Technology | Version / Notes | Role |
|---|---|---|---|
| Runtime | Node.js | v22.x LTS (no hard pin) | Server runtime |
| Package manager | npm | — | Dependencies & scripts |
| HTTP framework | Express | ^4.18.2 | Local server (`server.js`) + API handlers |
| Database | MongoDB Atlas | via Mongoose 7 ODM | Persistent storage |
| ODM | Mongoose | ^7.5.0 | Schemas/queries (`api/_models/`) |
| Auth (server) | `firebase-admin` | ^13.5.0 | Verifies Firebase ID tokens (Bearer JWTs) |
| Auth (client) | Firebase JS SDK | **v10.12.2** (modular ESM, v8-style facade `window.LinklyFirebase`) | Client session state |
| Sign-in | Google Identity Services (`accounts.google.com/gsi/client`) | current | Native FedCM active prompt / One Tap + OAuth popup fallback |
| Cryptography | Node `crypto` | built-in | `lk_live_` API keys (SHA-256), scrypt link passwords, HMAC webhooks & daily-rotating visitor hashes |
| Hosting (prod) | Vercel Serverless Functions | 11 functions + 5 routed handlers (`api/_handlers/`) + cron | Production deployment |
| Hosting (dev) | Express + nodemon | ^3.0.1 (`nodemon`) | `npm run dev` on `:5000` |
| Middleware / libs | `cors`, `dotenv` | ^2.8.5, ^16.3.1 | CORS, env config |
| Frontend | Vanilla HTML5 / CSS3 / JavaScript | ES2022+, **zero frameworks, zero build step** | Single responsive pages with translucent glass design system |
| QR codes | qrcodejs | 1.0.0 (self-hosted in `public/vendor/`, MIT) | QR preview + framed PNG download & copy |
| Fonts | Google Fonts | Inter, Sora, Playfair Display | Body / display / footer accent |
| PWA | Hand-written service worker + Web App Manifest | `public/sw.js` (`linkly-v30`), `public/version.json` (`2.3.1`) | Offline app shell + non-disruptive versioned update toast |
| SEO | canonical, Open Graph, Twitter cards, JSON-LD, `robots.txt`, `sitemap.xml`, branded `404` | — | Discoverability & social previews |
| Testing | Node built-in test runner (`node --test`) | **48 tests / 6 files** | `npm test` |
| Browser QA | Playwright harness (stubbed Firebase v10 ESM modules) | external harness | Desktop + mobile flow checks, local captures in `artifacts/` (gitignored) |
| CI | GitHub Actions | push to `main` + pull requests | Automated test suite + concurrency cancellation |
| Dependency updates | Dependabot | `.github/dependabot.yml` | Scheduled dependency PRs |
| VCS | Git / GitHub | `main` branch | Trunk-based, `2.x` versioned commits logged in `COMMIT-HISTORY.md` |

---

## 3. Architecture

- **Dual deployment target, one codebase:** the same API modules run under Express (`server.js`, port `5000`) locally and as Vercel Serverless Functions (`api/*.js`) in production, sharing models and helpers from `api/_models/` and `api/_utils/`.
- **Function-budget routing (Vercel Hobby compatible):** 11 serverless function files sit directly in `api/`, while 5 secondary handlers live in `api/_handlers/` (`domains`, `profile`, `webhooks`, `workspaces`, `v1-bulk`) and are dispatched via `vercel.json` rewrites to `api/account.js?__r=...` and `api/v1/links.js?__r=bulk`.
- **Static frontend, zero build step:** single responsive pages (`index.html`, `dashboard.html`, `bio.html`, `api.html`, `privacy.html`, `terms.html`, `404.html`) built with CSS custom properties and translucent glass surfaces (`ambient-canvas`, progressive header blur veil, `liquid-glass`, solid brand-blue controls, slow cross-fade theme switching); mobile layouts live in `mobile.css` (`≤760px`), and legacy `/m/*` URLs 301-redirect.
- **Data model (9 Mongoose collections):** `Url` (owner attribution, atomic `clickCount`, pre-aggregated `clicksByDay`, tags, notes, pinning, password hash, click limit, schedule, smart routing, A/B variants, OG metadata), `Click` (coarse dimensions with 90-day TTL), `ApiKey` (SHA-256 hash + scopes), `RateLimit` (persistent sliding window), `Profile` (link-in-bio pages), `Webhook` (HMAC-signed milestone alerts + delivery logs), `Domain` (custom domain TXT verification), `Workspace` (shared teams & roles), and `IdempotencyKey` (safe API retries).
- **Two auth planes:** browser sessions use Firebase ID tokens verified by `firebase-admin`; the public REST API uses `lk_live_...` keys hashed with SHA-256, scoped (`links:read`, `links:write`, `stats:read`), revocable, and capped at 10 active keys per account.
- **Routing:** short codes are 3–12 chars (`[a-zA-Z0-9_-]{3,12}`), matched by Vercel rewrite into `api/redirect.js`. Also supports `/preview/:code`, `/:code+` safe previews, `/u/:handle` link-in-bio pages, `/demo`, and `/docs`.
- **Request security pipeline:** credential verification → fail-closed ownership/role check → Mongo-backed rate limiting (in-memory fallback on DB outage) → strict input validation → `503` service-unavailable responses when MongoDB is unreachable (`/api/shorten`, `GET /api/links`, `/api/health`).

---

## 4. Feature inventory

1. **Shortening & aliases** — custom alias regex + reserved-route validation, self-shortening loop guard, Mongo `11000` race handling, word-list fallback codes invariant-tested against the rewrite pattern, UTM builder, clipboard paste, and `sessionStorage` URL pre-fill across sign-in.
2. **Redirect pipeline & safety** — parallelized `Url.updateOne` + `Click.create`, bot/preview filtering, custom OG/Twitter preview cards for bots, safe link preview (`/{code}+` and `/preview/{code}`), optional `utm_*` forwarding, click-limit auto-expiry (`maxClicks` → `410`), scheduled activation (`startsAt` → `425`), scrypt password gate, smart routing (device/OS/country), and weighted A/B destination variants (`api/_utils/routing.js`).
3. **Dashboard** — single-query `$facet` aggregation returning account-wide KPIs (`Total Links`, `Total Clicks`, `Unique Visitors`, `Top Link`), 30-day click series with interactive tooltip + 7-day delta, traffic breakdown, and daily quota pill. Includes in-dashboard `+ New link`, search (regex-escaped), sort (`newest`, `oldest`, `clicks_desc`, `clicks_asc`, `expiring`), date filters (`All`, `7d`, `30d`), tags & notes, pinning, cloning, owner pause/resume, expiry editing, bulk actions (`delete`, `pause`, `resume`, `tag`, `export`), bulk shorten import, and keyboard shortcuts (`N`, `/`, `R`).
4. **Analytics & privacy** — shared aggregation pipeline (`api/_utils/analytics.js`) for top referrers, devices, countries, browsers, OSes, UTM sources, and campaigns (account-wide and per link). Unique visitors use a daily-rotating salted HMAC of IP + user-agent; raw IPs and full user-agents are never stored.
5. **QR codes** — preview modal with framed PNG download and clipboard image copy (self-hosted `qrcodejs`).
6. **Exports** — `GET /api/links?format=csv` (RFC 4180 quoting + formula-injection guard), per-link stats CSV/JSON export from the dashboard modal and `GET /api/v1/links/{code}/stats?format=csv`.
7. **Link-in-bio pages** — customizable `/u/:handle` pages (`Profile` model, `api/_handlers/profile.js`, `public/bio.html`).
8. **Webhooks** — HMAC-SHA256-signed milestone alerts (`10..10000` clicks) with delivery logs (`Webhook` model, `api/_utils/webhooks.js`, `api/_handlers/webhooks.js`).
9. **Custom domains** — registration and DNS TXT ownership verification (`Domain` model, `api/_handlers/domains.js`).
10. **Workspaces** — shared link management with `owner` / `editor` / `viewer` roles and rotatable invite tokens (`Workspace` model, `api/_utils/workspaces.js`, `api/_handlers/workspaces.js`).
11. **Public REST API v1 & keys** — `GET/POST /api/v1/links`, `POST /api/v1/links/bulk`, `GET/PATCH/DELETE /api/v1/links/{code}`, `GET /api/v1/links/{code}/stats`; scoped keys (`links:read`, `links:write`, `stats:read`), `Idempotency-Key` support, `120 req/min` per key with `X-RateLimit-*` headers, structured `{ error: { code, message } }` errors, OpenAPI 3.1 contract (`/openapi.json`), and interactive docs (`/api.html` with synced `curl` / JS / Python tabs).
12. **Live demo** — `/dashboard.html?demo=1` (also `/demo`) renders a seeded 12-link workspace, 30-day series, and 7 traffic groups completely client-side with guarded writes and CSV export.
13. **Google sign-in** — custom `.btn-google` button backed by Chrome's native FedCM active prompt (`mode: 'active'`), One Tap fallback, and `oauth2.initTokenClient` popup fallback → `signInWithCredential` → server-side `firebase-admin` verification.
14. **UI / UX & theme** — translucent glass surfaces over an ambient dot-grid canvas, progressive scroll-edge blur veil, floating pill topbar, solid single-color brand buttons/controls, slow `0.55s ease` cross-fade theme transition (with `prefers-reduced-motion` and `prefers-reduced-transparency` fallbacks), responsive layout (`≤760px`), `≥44px` tap targets, and focus-trapped modals.
15. **PWA & updates** — manifest, icons, offline app shell (`sw.js`), and non-disruptive glass update toast displaying the incoming `version.json` version with a one-click `Refresh` button.
16. **Security & ops** — persistent Mongo-backed rate limiting + daily user quota, strict CSP / HSTS / `X-Frame-Options: DENY` / `nosniff` / `Referrer-Policy` / `Permissions-Policy`, account deletion wiping links/clicks/keys/profiles/webhooks/domains/workspaces + Firebase user, `ADMIN_UIDS` moderation takedown API, daily cron cleanup (`CRON_SECRET`) removing expired links and pruning `clicksByDay` keys older than 90 days, and `/api/health` readiness probe.
17. **SEO & legal** — canonical/OG/Twitter/JSON-LD tags, `robots.txt`, `sitemap.xml`, dual HTML/JSON `404` handling, plus `privacy.html` and `terms.html`.

---

## 5. Quality & testing

- **`npm test` — 48 tests across 6 files (`node --test`):** covers link creation/alias/expiry validation, `PATCH` ownership & fail-closed guards, `$facet` aggregates/search escaping/date filters, redirect integrity/click events/expiry `410`s/bot filtering, word-list ↔ rewrite invariants, smart routing/A/B variants, scrypt passwords, workspace permissions, cleanup pruning, and account deletion.
- **CI:** GitHub Actions (`.github/workflows/ci.yml`) runs the test suite on every push to `main` and every pull request, with concurrency cancellation.
- **Documentation layout:**
  - `README.md` — overview, live demo, architecture, API reference, local setup, and structure
  - `PROJECT-INFO.md` — this technical summary
  - `COMMIT-HISTORY.md` — versioned changelog (`2.0.0` → `2.3.2`)
  - `docs/AUDIT-REPORT.md` — historical baseline audit (2026-09-22 snapshot)
  - `docs/screenshots/` — README screenshots (light + dark)
  - `public/api.html` + `public/openapi.json` — public REST API reference & contract

---

## 6. Scale metrics

- **94** git-tracked files; **~12,958 lines** across **63** JS/HTML/CSS files (excluding vendored `qrcode.min.js`).
- **11** Vercel serverless function files + **5** routed handlers in `api/_handlers/`.
- **9** Mongoose models (`Url`, `Click`, `ApiKey`, `RateLimit`, `Profile`, `Webhook`, `Domain`, `Workspace`, `IdempotencyKey`).
- **13** shared backend utilities in `api/_utils/`.
- **48** automated tests across **6** test files.
- **0** frontend frameworks, **0** build steps.
- **30-day** pre-aggregated chart window; **90-day** raw click retention (TTL) and `clicksByDay` pruning.
- **120 req/min** per API key; **50 links/day** default per-user quota; **10** active API keys max.
- Demo workspace: **12** links, **30** days of series data, **7** traffic dimensions.

---

## 7. Engineering practices

- Fail-closed authorization when owner data is missing or role permissions do not match.
- Atomic MongoDB updates for click counters; parallelized redirect write path.
- Pre-aggregated daily buckets + single-query `$facet` dashboard load.
- Regex-metacharacter escaping on user-supplied search strings; formula-injection guards on CSV export.
- Cryptographic hygiene: SHA-256 hashed API keys shown once, scrypt password hashing, HMAC-signed webhooks, daily-rotating visitor hashes (no raw IP/UA persisted).
- Graceful degradation: in-memory rate-limit fallback and explicit `503` DB-outage responses.
- Self-hosted QR library + strict CSP allowlisting.
- Automated CI on push/PR and Dependabot updates.
- Clean trunk-based Git history with versioned commits (`2.x`, rolling `.10` → next minor).

---

## 8. Keywords

link management, URL shortener, click analytics, unique visitors, UTM attribution, smart routing, A/B testing, link-in-bio, webhooks, custom domains, workspaces, Node.js, Express, REST API, API keys, SHA-256, scrypt, HMAC, idempotency, OpenAPI 3.1, MongoDB, Mongoose, Firebase Authentication, firebase-admin, Google Identity Services, FedCM, Vercel serverless, PWA, service worker, CSV export, rate limiting, Content-Security-Policy, SEO, JSON-LD, responsive design, dark mode, accessibility, vanilla JavaScript, ES modules, node:test, GitHub Actions.
