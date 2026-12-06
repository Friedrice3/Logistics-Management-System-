<div align="center">
  <img src="./docs/assets/parcel-logo.svg" alt="Parcel Logo" width="124" height="124" />
  <h1>parcel.</h1>
  <p>
    <img src="https://img.shields.io/badge/Node.js-%E2%89%A522-176b52?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js >= 22" />
    <img src="https://img.shields.io/badge/Express-5.1-222222?style=flat-square&logo=express&logoColor=white" alt="Express 5.1" />
    <img src="https://img.shields.io/badge/PostgreSQL-lms2-336791?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL lms2" />
    <img src="https://img.shields.io/badge/Leaflet-1.9.4-199900?style=flat-square&logo=leaflet&logoColor=white" alt="Leaflet 1.9.4" />
    <img src="https://img.shields.io/badge/Tests-76%20Unit%20%2B%2011%20PG-176b52?style=flat-square" alt="Tests" />
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-176b52?style=flat-square" alt="License: MIT" /></a>
  </p>
  <p>
    <strong>English</strong> | <a href="./README.zh.md">繁體中文</a>
  </p>
</div>

<p align="center">
  A role-based Logistics Management System built with Node.js, Express, and PostgreSQL (<code>lms2</code>).
</p>

<p align="center">
  Try our live demo! : https://parcel-lms.onrender.com
</p>

> [!CAUTION]
> **Security & Contribution Rules (Read First)**
>
> - **NEVER** commit database TLS certificates (`certs/`) or `.env` files to GitHub.
> - **NEVER** write real database URIs, Supabase Project URLs/Refs, pooler hosts, API keys, or passwords into any `.md` documentation, reports, or source files (automatically checked by `npm test`).
> - Request database credentials and CA certificates from maintainer **FriedRice3**. Always create a feature branch and open a Pull Request rather than pushing directly to `main`.

---

## Feature Overview

| Role | UID Prefix & Table | Key Capabilities |
| --- | --- | --- |
| **Admin** | `A*` · `lms2.admins` | Search all orders, create orders (with saved or new customer addresses), assign drivers (concurrency-safe 10-order cap), resolve damage/return exceptions with audit history, view order tracking timelines & popup maps, manage Driver Directory (`/drivers`) and Admin Directory (`/admins`) |
| **Driver** | `S*` · `lms2.staff` | View assigned orders (privacy-masked to customer surname + last 4 phone digits; clickable stat cards for instant filtering), advance delivery sequentially (Start Delivery → Confirm Delivery), post manual location updates with optional GPS while out for delivery, report parcel damage, and plan multi-stop delivery routes (`/routes`) |
| **Customer** | `C*` · `lms2.customers` | Self-register, sign in, manage profile and password, track personal parcel timelines & on-demand popup maps, view sanitized exception history, and submit return requests (no-reason within 7 days; 10–300 character reason after 7 days) |

---

## Quick Start

Requires **Node.js 22+** and PostgreSQL with TLS certificate verification enabled.

```sh
git clone https://github.com/Friedrice3/Logistics-Management-System-.git
cd Logistics-Management-System-
npm install
cp .env.example .env
# 1. Obtain the SSL CA certificate from the maintainer or database console and place it under certs/
# 2. Fill in DATABASE_URL, DATABASE_CA_PATH, PORT (e.g., 3001), and optional mail settings (Brevo HTTPS API or SMTP) in .env
npm run db:init
npm start
```

Open the URL printed in the terminal (e.g., `http://localhost:3001/login`). Do not open HTML files directly or via Live Server.

- **Fresh schema setup**: `npm run db:init` applies `database/schema.sql` to create all 11 tables under `lms2`. First-time initial Admin bootstrapping requires `BOOTSTRAP_EMAIL` and `BOOTSTRAP_PASSWORD` in `.env` (default login name: `Admin`).
- **Existing database upgrades**: Run the migrations in order:
  ```sh
  npm run db:password-reset:up
  npm run db:order-exceptions:up
  npm run db:order-exception-audit:up
  npm run db:order-photos:up
  npm run db:order-tracking:up
  ```
  Rollback scripts are `db:order-tracking:down`, `db:order-photos:down`, `db:order-exception-audit:down`, `db:order-exceptions:down`, and `db:password-reset:down` (orders in statuses 5–7 must be resolved back to 1–4 before rolling back `003`).
- **Proof photo storage (optional)**: Set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `ORDER_PHOTOS_BUCKET=order-photos` (private bucket, 2 MB max, JPEG/PNG/WebP) in `.env`. Images are proxied through same-origin API endpoints so the project URL is never exposed to browsers.
- **Reverse-proxy deployment**: Defaults to `HOST=127.0.0.1` and `COOKIE_SECURE=false`. Set `HOST`, `COOKIE_SECURE=true`, and `TRUST_PROXY` behind HTTPS proxies.

---

## Accounts, Security & Admin Management

- **Table-backed roles**: Backend roles are derived directly from the source table (`customers` / `staff` / `admins`). PostgreSQL generates prefixed UIDs (`C*`, `S*`, `A*`), and cross-table triggers enforce case-insensitive login-name and email uniqueness across all three tables.
- **Passwords & Sessions**: Salted `scrypt` hashes are stored in `lms2.passwords` in the same transaction as account creation (with deferrable foreign keys checked at `COMMIT`). Sessions use `HttpOnly`, `SameSite=Strict` cookies with SHA-256 token digests stored in `lms2.sessions` (8-hour TTL, single active session per UID).
- **Password Change & Email Recovery**: Passwords must be 12–256 characters; changing or resetting revokes all sessions immediately. All roles share `/forgot-password` for 15-minute single-use recovery links via Brevo HTTPS API (`BREVO_API_KEY` + `MAIL_FROM`) or SMTP (60-second cooldown, 5 requests per 15 minutes per IP; tokens verified via POST JSON body).
- **Driver Directory (`/drivers`)**: Admins view all drivers, delivery methods (`1` On Foot, `2` Motorcycle, `3` Car), live active workloads (statuses 2 & 3 only, cap 10), and create new driver accounts.
- **Admin Directory (`/admins`)**: Admins view all Admin accounts (highlighting the signed-in account with a `目前登入` badge) and create additional Admins. Creating a new Admin requires **current Admin password re-authentication**, verified atomically via `FOR UPDATE` in the same transaction and protected by a dedicated brute-force rate limiter (`403` on wrong password, `429` after 15 failures). New Admins receive independent `A*` UIDs and independent sessions; Admin deletion is intentionally omitted to prevent accidental lockout.

---

## Order Lifecycle & Exception Audit

```text
Normal Delivery Flow:
1 CREATE ─▶ 2 ASSIGNED ─▶ 3 OUT_FOR_DELIVERY ─▶ 4 DELIVERED

Exception / Return Flow (audited atomically in lms2.order_events):
1/2/3 (Admin) or own 2/3 (Driver) ────▶ 5 DAMAGED_RETURN (immediately frees driver capacity slot)
4 DELIVERED (Customer) ───────────────▶ 6 RETURN_REQUESTED (no-reason within 7 days; 10–300 chars after; max 3 per order)
5 / 6 (Admin confirm_return) ─────────▶ 7 RETURNED
6 (Admin reject_return) ──────────────▶ 4 DELIVERED (preserves original delivered_at; 1–300 char note)
```

- Package dimensions are entered/displayed in `cm` (up to 3 decimals) and stored in `mm` using integer arithmetic to avoid floating-point drift; weight range is `0.01–999.99 kg`.
- The 7-day return window compares database `now()` against `COALESCE(delivered_at, up_date, cdate)`. Character limits count Unicode code points to match PostgreSQL `char_length()`.
- Strict role privacy: Customers never receive internal `exceptionBy` / `actorUid` / `uploadedBy` / `recordedBy` fields; Drivers only receive delivery addresses, customer surnames, and the last 4 digits of recipient phone numbers.
- **Delivery & exception proof photos (`lms2.order_photos`)**: Optional photo uploads when confirming delivery, reporting damage, or requesting a return. The client automatically resizes/compresses large photos (> 1.5 MB) via `<canvas>` to ≤ 1600px and ≤ 2 MB; the backend verifies binary magic bytes and role ownership, then proxies images into the Order Details `DELIVERY PROOF` gallery and lightbox.
- **Parcel tracking (`lms2.track`)**: Lifecycle milestones (order created, assigned, out for delivery, delivered, damage reported, return confirmed) are recorded atomically. Only the assigned Driver on an `OUT_FOR_DELIVERY` (`3`) order can post manual location updates with optional browser GPS coordinates and notes (up to 50 entries per order, rate-limited). Admins and Customers view the read-only tracking timeline inside Order Details and open an on-demand lazy-loaded Leaflet popup map showing both parcel checkpoints and the delivery destination pin.

---

## Driver Route Planning (`/routes`)

Drivers with active `OUT_FOR_DELIVERY` orders can compute an optimized stop sequence, driving path, total distance, and ETA (supporting open-ended final stops or returning to start) and confirm delivery directly from the route view. See [src/routing/README.md](./src/routing/README.md) for technical details.

---

## API Reference

| Method & Path | Access | Description |
| --- | --- | --- |
| `GET /healthz` | Public | Lightweight health probe (`{ ok: true }`) |
| `POST /api/login` | Public | Authenticate with login name and password (rate-limited) |
| `POST /api/register` | Public | Customer self-registration (rate-limited) |
| `POST /api/logout` | Signed-in | Revoke current session and clear cookie |
| `POST /api/forgot-password` | Public | Send password recovery email (uniform response) |
| `POST /api/reset-password/verify` | Public | Validate recovery token via JSON body |
| `POST /api/reset-password` | Public | Set new password and revoke existing sessions |
| `GET /api/me` | Signed-in | Fetch current signed-in account |
| `POST /api/me/profile` | Signed-in | Update own profile (clears pending reset tokens) |
| `POST /api/me/password` | Signed-in | Verify current password, update hash, revoke sessions |
| `GET /api/admin/drivers` | Admin | List drivers with active workloads |
| `POST /api/admin/drivers` | Admin | Create a driver account (`S*`) |
| `GET /api/admin/admins` | Admin | List Admin accounts |
| `POST /api/admin/admins` | Admin | Create an Admin account (`A*`) with password re-authentication |
| `GET /api/orders` | Role-scoped | Search & paginate orders with role-specific counters |
| `POST /api/orders` | Admin | Atomically create address, package, and `CREATE` order |
| `GET /api/orders/:id` | Admin / Customer | Order details, `order_events` audit log, `tracks` timeline, and `photos` list |
| `GET /api/orders/:id/destination` | Admin / Customer | On-demand recipient address geocoding for the tracking map destination pin (rate-limited) |
| `POST /api/orders/:id/tracks` | Driver | Assigned driver posts a manual location update with optional GPS coordinates and note (rate-limited) |
| `POST /api/orders/:id/photos?kind=...` | Role-scoped | Upload `delivery`, `damage`, or `return` proof photo (2 MB max, magic-byte checked) |
| `GET /api/orders/:id/photos/:photoId` | Role-scoped | Role-checked same-origin proxy streaming of private order photos |
| `GET /api/orders/customers?q=...` | Admin | Look up customer accounts |
| `GET /api/orders/customers/:id/addresses` | Admin | List saved addresses for a customer |
| `GET /api/orders/available-drivers` | Admin | List drivers under the 10-order capacity limit |
| `POST /api/orders/:id/assign` | Admin | Lock driver and assign order (enforces 10-order cap) |
| `POST /api/orders/:id/start` | Driver | Start delivery (`2 -> 3`) |
| `POST /api/orders/:id/deliver` | Driver | Confirm delivery (`3 -> 4`, records `delivered_at`) |
| `POST /api/orders/:id/damage` | Admin / Driver | Report parcel damage (`-> 5`) |
| `POST /api/orders/:id/return-request` | Customer | Request parcel return (`4 -> 6`) |
| `POST /api/orders/:id/resolve-exception` | Admin | Confirm return (`-> 7`) or reject return (`6 -> 4`) |
| `GET /api/delivery/orders` | Driver | Active `OUT_FOR_DELIVERY` manifest |
| `GET /api/delivery/locations?q=...` | Driver | Geocode address or landmark |
| `POST /api/delivery/plan` | Driver | Optimize stop sequence and compute route geometry |

---

## Project Layout

```text
.
├── public/
│   ├── pages/                 HTML views (login, register, orders, routes, drivers, admins, etc.)
│   ├── js/                    Page modules, shared/ utilities, orders/ & routes/ controllers
│   └── css/                   base, auth, workspace, drawers, orders, and routes stylesheets
├── src/
│   ├── server.js              HTTP startup, env/schema checks, graceful shutdown
│   ├── application.js         Express app, CSP, session middleware, rate limits, error handling
│   ├── users.js               Account queries, registration, re-authenticated Admin creation
│   ├── password-reset.js      Email password recovery and token lifecycle
│   ├── orders.js              Order transactions, assignment locking, state machine, audit log
│   ├── order-photos.js        Proof photo RBAC, orphan cleanup, and proxy streaming
│   ├── order-tracking.js      Tracking RBAC, automatic milestones, and driver location updates
│   ├── order-routes.js        Order, photo, and tracking API routes and role guards
│   ├── order-validation.js    Field limits, search parsing, Unicode checks, cm/mm conversion
│   ├── storage.js             Supabase Storage REST client, magic-byte check, in-memory mock
│   ├── delivery-routes.js     Driver route planning API
│   ├── routing/               Geocoding, OSRM matrix/route client, Held–Karp optimization
│   ├── auth.js & db.js        scrypt hashing, SHA-256 token digest, PostgreSQL pool & TLS
│   ├── rate-limit.js          Fixed-window rate limiter with max-entry eviction
│   └── mailer.js              Brevo HTTPS API v3 & Nodemailer SMTP password reset mailer
├── database/
│   ├── schema.sql             Complete lms2 schema (11 tables, triggers, constraints)
│   └── migrations/            Incremental 002–006 up/down SQL migrations
├── scripts/                   setup.js, initialize.js, and migrate-*.js CLI runners
├── tests/                     76 offline unit/security tests & integration/orders.test.js (PG)
├── .github/workflows/ci.yml   GitHub Actions CI (Node 22 unit tests, Prettier, Postgres 17)
├── docs/assets/               README brand artwork
└── certs/                     Local TLS CA directory (.gitignored, never committed)
```

---

## Testing & Verification

```sh
npm test                  # 76 offline unit, RBAC, rate-limit, and secret-hygiene tests
npm run format:check      # Prettier code style check
```

To run the local PostgreSQL integration suite (requires an isolated local database whose name starts with `lms_orders_test_`; never reads `.env`):

```sh
LMS_TEST_DATABASE_URL='postgresql://TEST_USER:TEST_PASSWORD@127.0.0.1:5432/lms_orders_test_example' \
  node --test tests/integration/orders.test.js
```

> The local test PostgreSQL instance must allow creating schemas and have `anon` and `authenticated` roles present for the schema's `REVOKE` statement. The suite verifies role isolation, concurrent assignment capping, exception audit history, UID privacy, Admin directory listing, password re-authentication, proof photo upload/streaming, and parcel tracking milestones & driver-only location updates.

### Out of Current Scope

- Deleting/deactivating Admin accounts, role changes, order cancellation/reassignment/editing, and standalone address book management.

---

## Tech Stack & Third-Party Attributions

This project is built with the following open-source technologies, libraries, and external data providers:

- **Runtime & Backend**: [Node.js](https://nodejs.org/) (≥ 22, native ESM, `node:crypto`, `node:test`, `--env-file`), [Express](https://expressjs.com/) (v5.1)
- **Database & Storage**: [PostgreSQL](https://www.postgresql.org/) ([node-postgres / `pg`](https://node-postgres.com/), `lms2` schema with TLS), [Supabase Storage](https://supabase.com/storage) REST API (optional, for private proof photo proxying)
- **Frontend**: Vanilla HTML5 / CSS3 / ES Modules (zero-build), `<dialog>`, `<canvas>` client-side image compression, and Browser Geolocation API
- **Email & Tooling**: [Brevo Transactional Email API](https://developers.brevo.com/) (HTTPS password recovery) and [Nodemailer](https://nodemailer.com/) (SMTP password recovery), [Prettier](https://prettier.io/) (v3.6 formatting), GitHub Actions (CI checks)
- **Map Rendering**: [Leaflet](https://leafletjs.com/) (v1.9.4, vendored locally, BSD-2-Clause) with **Esri World Street Map** tiles and provider attributions
- **Geocoding**: Hong Kong **DATA.GOV.HK Address Lookup Service (ALS)** and [OpenStreetMap / Nominatim](https://www.openstreetmap.org/copyright)
- **Routing**: [OSRM](http://project-osrm.org/) (configurable via `ROUTING_OSRM_URL` for self-hosted instances)

---

## License

This project is licensed under the **[MIT License](./LICENSE)** (Copyright © 2026 Friedrice3). See [LICENSE](./LICENSE) for details.
