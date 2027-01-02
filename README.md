# Linkly — Link management & analytics platform

Branded short links, privacy-conscious click analytics, smart routing, QR codes, link-in-bio pages, webhooks, workspaces, and a documented REST API — built on Node.js/Express, MongoDB, and Firebase, deployed on Vercel with zero frontend frameworks or build steps.

[![Live Demo](https://img.shields.io/badge/Live-Demo-2563eb?style=for-the-badge&logo=vercel&logoColor=white)](https://linkly-link.vercel.app)
[![Open Live Demo](https://img.shields.io/badge/Open-Live_Demo-0f766e?style=for-the-badge&logo=googlechrome&logoColor=white)](https://linkly-link.vercel.app/dashboard.html?demo=1)
[![Tests](https://github.com/abustark/linkly/actions/workflows/ci.yml/badge.svg)](https://github.com/abustark/linkly/actions/workflows/ci.yml)
![Status](https://img.shields.io/badge/Status-Feature_Complete-16a34a?style=for-the-badge)
![Node.js](https://img.shields.io/badge/Node.js-Express-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-Atlas-47A248?style=for-the-badge&logo=mongodb&logoColor=white)
![Firebase](https://img.shields.io/badge/Auth-Firebase-DD2C00?style=for-the-badge&logo=firebase&logoColor=white)

> **Try it without an account:** open the [live demo dashboard](https://linkly-link.vercel.app/dashboard.html?demo=1) (or [`/demo`](https://linkly-link.vercel.app/demo)). It renders a seeded 12-link workspace entirely in the browser — no sign-in, no database writes.

> **Status:** Linkly is **feature-complete** for its scope and in maintenance mode. See [`PROJECT-INFO.md`](PROJECT-INFO.md) for full architecture, metrics, and technical specifications, and [`COMMIT-HISTORY.md`](COMMIT-HISTORY.md) for the release log.

## Screenshots

| Home | Dashboard |
| --- | --- |
| ![Linkly home — light](docs/screenshots/home-light.png) | ![Linkly dashboard — light](docs/screenshots/dashboard-light.png) |
| ![Linkly home — dark](docs/screenshots/home-dark.png) | ![Linkly dashboard — dark](docs/screenshots/dashboard-dark.png) |

## Features

### Short links & routing
- Custom aliases (3–12 chars) with reserved-route and self-shortening loop protection
- Expiration (`1d`, `7d`, `30d`, or never), click limits (`maxClicks` → `410`), and scheduled activation (`startsAt` → `425`)
- Optional `scrypt` password-protected links with a CSP-safe gate
- Smart routing rules (device, OS, country) and weighted A/B destination variants
- Safe link preview at `/{code}+` and `/preview/{code}`
- Custom Open Graph / Twitter preview cards served to crawlers
- Optional `utm_*` query forwarding, plus a built-in UTM builder and clipboard paste on Home
- QR code preview modal with framed PNG download and clipboard image copy (self-hosted `qrcodejs`)

### Dashboard & collaboration
- Single-query `$facet` analytics: account KPIs, 30-day trend chart with hover/touch/keyboard tooltips and 7-day delta, and daily quota indicator
- In-dashboard `+ New link`, destination/expiry editing, owner pause/resume, cloning, pinning, tags, notes, search, sort, date filters (`All`, `7d`, `30d`), and pagination
- Bulk actions (delete, pause, resume, tag, export selected CSV) and bulk shorten import
- Keyboard shortcuts (`N`, `/`, `R`) and per-link analytics modal with CSV/JSON export
- Link-in-bio pages (`/u/:handle`), custom domains with DNS TXT verification, and shared workspaces (`owner` / `editor` / `viewer` roles + invite tokens)
- Translucent glass UI, solid single-color buttons, slow cross-fade dark/light theme transition, single responsive layout (`≤760px`), installable PWA, and non-disruptive versioned update toast

### Analytics & privacy
- Referrers, devices, countries, browsers, operating systems, UTM sources, and campaigns (account-wide and per link)
- Unique-visitor estimation using a daily-rotating salted HMAC derived from IP + user-agent (raw IP and full UA are never persisted)
- Bot/preview filtering so crawlers do not pollute click counts
- 90-day raw click TTL retention and scheduled pruning of older `clicksByDay` buckets

### Public REST API & webhooks
- Full CRUD, bulk shortening, and per-link stats under `/api/v1/links`
- Scoped API keys (`links:read`, `links:write`, `stats:read`), stored as SHA-256 hashes and shown once
- `Idempotency-Key` support, `120 req/min` per key with `X-RateLimit-*` headers, and structured errors
- HMAC-SHA256-signed webhooks for click milestones (`10`–`10000`) with delivery logs
- OpenAPI 3.1 contract at [`/openapi.json`](https://linkly-link.vercel.app/openapi.json) and interactive reference at [`/api.html`](https://linkly-link.vercel.app/api.html) (or `/docs`)

### Security & operations
- Google sign-in via native FedCM active prompt / One Tap with OAuth popup fallback
- Persistent MongoDB-backed sliding-window rate limiting (with in-memory fallback) and daily per-user quota
- Account deletion wiping links, clicks, API keys, profiles, webhooks, domains, workspaces, and the Firebase user
- Moderation takedown endpoint (`ADMIN_UIDS`), daily expiry cleanup cron (`CRON_SECRET`), and `/api/health` readiness probe
- Explicit `503` responses when MongoDB is unreachable (`/api/shorten`, `GET /api/links`, `/api/health`)
- Strict HSTS, CSP, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, and `Permissions-Policy` headers
- Privacy Policy, Terms, SEO metadata (canonical, OG, JSON-LD, `robots.txt`, `sitemap.xml`), and branded `404`/`410` pages

## Architecture

```mermaid
flowchart LR
    U[User] -->|static pages| V[Vercel CDN]
    U -->|Google sign-in| F[Firebase Auth]
    V -->|/api/*| S[Express / Vercel Functions]
    S -->|Mongoose| M[(MongoDB Atlas)]
    S -->|verify ID token| F
    R[Visitor] -->|GET /:code| S
    S -->|302 / preview / gate| D[Destination]
    S -->|parallel click write| M
```

Vercel's Hobby plan limits deployments to 12 serverless function files. Linkly keeps **11** function files under `api/` and dispatches 5 additional handlers in `api/_handlers/` (`domains`, `profile`, `webhooks`, `workspaces`, `v1-bulk`) through `vercel.json` rewrites to `api/account.js` and `api/v1/links.js`.

## Tech stack

- **Frontend:** HTML, CSS, vanilla JavaScript (ES modules, no framework or build step)
- **Backend:** Node.js, Express, Vercel Serverless Functions
- **Database:** MongoDB Atlas (Mongoose 7) with TTL and compound indexes
- **Auth:** Firebase Authentication (v10 modular ESM) + `firebase-admin` + Google Identity Services (FedCM)
- **Deployment:** Vercel (static hosting + serverless functions + daily cron)

## Public API quick start

Create a key in **Dashboard → account menu → API keys** (or visit `/dashboard.html?open=api-keys`), then:

```bash
curl -X POST https://linkly-link.vercel.app/api/v1/links \
  -H "Authorization: Bearer $LINKLY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://example.com/a/long/path","alias":"launch","expiresIn":"30d"}'
```

Reference: **[`/api.html`](https://linkly-link.vercel.app/api.html)** · OpenAPI 3.1: **[`/openapi.json`](https://linkly-link.vercel.app/openapi.json)**

## API endpoints

**Public v1 API (API key):**
- `GET /api/v1/links` — list links (pagination, search, date filters)
- `POST /api/v1/links` — create a link (supports `Idempotency-Key`)
- `POST /api/v1/links/bulk` — batch-create links
- `GET /api/v1/links/{code}` — fetch a single link
- `PATCH /api/v1/links/{code}` — update destination, expiry, pause/resume, or routing options
- `DELETE /api/v1/links/{code}` — delete link and click events
- `GET /api/v1/links/{code}/stats` — per-link analytics (`?format=csv` or JSON)

**Dashboard & platform API (Firebase ID token unless noted):**
- `POST /api/shorten` — create a short link (quota + optional expiry/options)
- `GET /api/links` — links, KPIs, 30-day series, traffic (`?format=csv`, `?shortCode=<code>&stats=1`)
- `POST /api/links` — bulk actions (`delete`, `pause`, `resume`, `tag`, CSV export)
- `PATCH /api/links?shortCode=<code>` — update destination, expiry, pause/resume, tags, notes, pinning
- `DELETE /api/links?shortCode=<code>` — delete a link and its click events
- `GET/POST/DELETE /api/keys` — manage API keys
- `GET/POST/PATCH/DELETE /api/profile` — link-in-bio page builder
- `GET/POST/PATCH/DELETE /api/webhooks` — webhook rules & delivery logs
- `GET/POST/DELETE /api/domains` — custom domains & DNS TXT verification
- `GET/POST/PATCH/DELETE /api/workspaces` — shared workspaces, members & invites
- `DELETE /api/account` — permanent account deletion (recent sign-in required)
- `GET /api/health` — MongoDB health probe (public)
- `POST /api/admin` — disable/enable a link (`ADMIN_UIDS`)
- `GET /api/cleanup` — cron-only expiry cleanup & 90-day bucket pruning (`Bearer $CRON_SECRET`)
- `GET /:shortCode` — redirect (`302`), safe preview (`/:code+`, `/preview/:code`), password gate, or branded `404`/`410`/`425`

## Local development

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and fill in values:
   - Required: `MONGODB_URI`
   - Firebase Admin: place your service-account JSON at `api/serviceAccountKey.json` (gitignored) **or** set `FIREBASE_SERVICE_ACCOUNT` (raw JSON or base64).
   - Optional: `PORT` (`5000`), `CORS_ORIGIN`, `ALLOWED_HOSTS`, `RATE_LIMIT_MAX` (`30`), `RATE_LIMIT_WINDOW_MS` (`60000`), `DAILY_LINK_QUOTA` (`50`), `VISITOR_HASH_SECRET`, `CRON_SECRET`, `ADMIN_UIDS`.
3. Start the dev server:
   ```bash
   npm run dev
   ```
4. Open `http://localhost:5000`.

### Deployment notes

- Configure `MONGODB_URI`, `FIREBASE_SERVICE_ACCOUNT`, `CORS_ORIGIN`, `VISITOR_HASH_SECRET`, `CRON_SECRET`, and optionally `ADMIN_UIDS` in Vercel Project Settings → Environment Variables.
- If MongoDB Atlas M0 pauses after inactivity, resume the cluster or update `MONGODB_URI` and redeploy; `/api/health` returns `200` when connected and `503` otherwise.
- `vercel.json` schedules `/api/cleanup` daily at `03:00 UTC` (disabled unless `CRON_SECRET` is set).
- Never commit `.env`, `api/serviceAccountKey.json`, or production secrets.

## Testing

- `npm test` runs **48 automated tests across 6 files** using Node's built-in test runner (`node --test`).
- GitHub Actions runs the suite on every push to `main` and every pull request; Dependabot handles dependency updates.
- Browser verification captures are kept local under `artifacts/` (gitignored).

## Project structure

```text
api/
  _handlers/         5 secondary handlers routed via vercel.json (domains, profile, v1-bulk, webhooks, workspaces)
  _models/           9 Mongoose schemas (ApiKey, Click, Domain, IdempotencyKey, Profile, RateLimit, Url, Webhook, Workspace)
  _utils/            13 shared helpers (analytics, apiKeys, database, firebase, generateCode, idempotency, linkUtils, passwords, rateLimit, routing, webhooks, words, workspaces)
  v1/                public REST API (links, [code], [code]/stats)
  account.js         account deletion + handler dispatcher
  admin.js           moderation disable/enable
  cleanup.js         cron expiry cleanup & 90-day pruning
  health.js          MongoDB readiness probe
  keys.js            API key CRUD/revoke
  links.js           dashboard list, search, aggregates, bulk actions, CSV, edits
  redirect.js        redirect, preview, password gate, smart routing, A/B, OG cards, click tracking
  shorten.js         short-link creation & quota enforcement
public/              static frontend (index, dashboard, bio, api, privacy, terms, 404, CSS, JS, sw.js, version.json)
public/demo-data.js  seeded workspace for the no-sign-in live demo
public/openapi.json  OpenAPI 3.1 contract
public/vendor/       self-hosted qrcode.min.js (MIT)
docs/
  AUDIT-REPORT.md    historical 2026-09-22 baseline audit snapshot
  screenshots/       README screenshots (light + dark)
test/                48 unit & integration tests across 6 files
.github/             GitHub Actions CI workflow & Dependabot config
server.js            local Express server (:5000)
vercel.json          redirects, rewrites, security headers & daily cron
PROJECT-INFO.md      complete technical facts sheet
COMMIT-HISTORY.md    versioned release log
```

## License

MIT — © ABu
