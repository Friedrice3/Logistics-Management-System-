GitHub Repository: https://github.com/Friedrice3/Logistics-Management-System-

# Parcel — Logistics Management System

**Group 40 | COMP3500SEF Software Engineering**

[To be completed: Names and Student IDs of all Group 40 members]

## Quick Start

Node.js 22+ is required. Copy `.env.example` to `.env`, set database and SMTP values, then initialise and start.

```bash
npm install
cp .env.example .env
npm run db:init
npm start
```

Open `http://localhost:3000/login`. The server binds `127.0.0.1` by default.

## 1. Project Context & Software Process

Parcel is a three-role logistics system for customers, drivers and administrators. The repository has 59 tracked files; since the `lms2` adaptation (`0b1220e`), five merged pull requests delivered drivers, orders, single-session login, drawers and password recovery, with driver counts added in `c555dfa`. HEAD is `5faad07` (2 December 2026). Branches and pull requests provide change control; `CHANGELOG.md` records releases. This follows Sommerville's evolutionary process (Chapter 2): a working prototype grows in small increments while earlier database and API behaviour stays compatible.

## 2. Requirements Engineering

Requirements came from implemented routes, schema and tests, not aspirational documents. Must-haves are secure accounts/sessions and the four-step order lifecycle; should-haves are driver capacity and password recovery. NFR-1 is security (scrypt, hashed tokens, same-origin JSON, server-side roles); NFR-2 responsiveness; NFR-3 maintainability through layers, Prettier and tests. Cancellation, returns, audit history and routing are excluded: no code implements them.

| ID | Requirement | Implementation | Verification |
| --- | --- | --- | --- |
| FR-1 | Login, single session, logout | `application.js`, `auth.js` | 15 application + 4 auth tests |
| FR-2 | Registration, profile, password reset | `users.js`, `password-reset.js`, `mailer.js` | 3 reset tests; profile/registration untested |
| FR-3 | Driver roster/create, 10-order cap | `users.js`, `orders.js` | 2 driver API + 1 count test; capacity integration unrun |
| FR-4 | Order lifecycle, role isolation | `order-routes.js`, `orders.js` | 4 unit tests; 6 integration unrun |

Sommerville's requirements view (Chapter 4) frames this matrix.

## 3. System Modelling

Five models in `report/diagrams/` are aligned to HEAD. `01-use-case.puml` defines Customer, Driver and Admin; sign-in is deliberately not an `<<include>>` because authentication is cross-cutting. `02-erd.puml` covers all eight `lms2` tables with PK/FK, unique constraints, checks, indexes and triggers. `03-order-state-machine.puml` contains only 1 CREATE → 2 ASSIGNED → 3 OUT_FOR_DELIVERY → 4 DELIVERED. `04-assign-order-sequence.puml` traces `assignOrder`'s staff and order row locks plus the `< 10` capacity test. `05-architecture.puml` shows `public/`, Express 5 `src/`, PostgreSQL and SMTP.

## 4. Architectural Design

The architecture is layered: presentation (`public/` HTML, CSS, ES modules), application (`src/application.js` and routers), services (`orders.js`, `users.js`, `password-reset.js`), infrastructure (`db.js`, `mailer.js`) and data (`lms2`). Dependencies point inward; SQL remains in services. Sessions are opaque 32-byte tokens stored only as SHA-256 digests, one per UID; cookies are HttpOnly and SameSite=Strict. Express adds CSP, nosniff, no-store, an 8 KB JSON limit and a 15-attempt login limiter. This follows Sommerville's architecture concerns (Chapter 6).

| ADR | Decision | Rationale |
| --- | --- | --- |
| ADR-1 | Static HTML + ES modules | minimal build surface |
| ADR-2 | Opaque DB session, one per UID | revocable, replay-resistant |
| ADR-3 | Transaction + row locks | prevents capacity races |

## 5. Design & Implementation

Order creation creates or reuses an address, then inserts a package and an order in one transaction; dimensions are converted from cm to mm with integer arithmetic. Drivers receive only id, status/statusName, address, customer family name and the last four phone digits. Assignment locks the staff row, then the order row, then counts active orders. The excerpt is the real `assignOrder` transaction from `src/orders.js`.

```js
export async function assignOrder(database, id, driver) {
  const oid = orderId(id);
  const driverId = accountId(driver, 'S');
  const client = await database.connect();
  try {
    await client.query('BEGIN');
    // Serialize assignments for this driver before checking their current load.
    const staff = await client.query('SELECT uid FROM lms2.staff WHERE uid = $1 FOR UPDATE', [
      driverId,
    ]);
    if (!staff.rowCount) throw orderError('找不到此送貨員。', 404);
    const order = await client.query('SELECT status FROM lms2.orders WHERE oid = $1 FOR UPDATE', [
      oid,
    ]);
    if (!order.rowCount) throw orderError('找不到此訂單。', 404);
    if (Number(order.rows[0].status) !== 1)
      throw orderError('此訂單已被指派或狀態已變更，請重新整理。', 409);
    const count = await client.query(
      'SELECT count(*)::integer AS total FROM lms2.orders WHERE duid = $1 AND status IN (2,3)',
      [driverId],
    );
    if (count.rows[0].total >= DRIVER_ORDER_LIMIT)
      throw orderError('此送貨員已接滿 10 張訂單，請選擇其他送貨員。', 409);
    await client.query('UPDATE lms2.orders SET duid = $1, status = 2 WHERE oid = $2', [
      driverId,
      oid,
    ]);
    await client.query('COMMIT');
    return { id: oid, status: 2, statusName: 'ASSIGNED' };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
```

A non-CREATE order or an active count of 10 or more rolls back; the trigger refreshes `up_date`.

## 6. Software Testing & Quality Assurance

`npm test` ran 31 cases, all 31 passing in 1.52 s. `npm run format:check` failed on 48 files because Windows CRLF conflicts with Prettier's LF default; `npx prettier --check --end-of-line auto` passed, so this is line endings, not style. No local PostgreSQL was available (`127.0.0.1:5432` closed; no `psql`), so the six integration subtests were not executed. In-memory timings (30 requests, not production): `/api/orders` p50 0.52 ms/p95 1.31 ms; `/api/login` p50 22.76 ms/p95 24.24 ms, dominated by scrypt.

| Test file | Cases | Focus |
| --- | ---: | --- |
| `application.test.js` | 15 | auth, sessions, drivers |
| `auth.test.js` | 4 | scrypt, token digests |
| `db.test.js` | 2 | TLS config |
| `initialize.test.js` | 3 | schema, bootstrap |
| `orders.test.js` | 4 | validation, read queries |
| `password-reset.test.js` | 3 | tokens, SMTP |
| **Total** | **31** | **31 pass, 0 fail** |

This is Sommerville's testing view (Chapter 8).

## 7. Software Evolution & Future Work

At HEAD there is no `Track` or audit-history table, only the overwriting `orders.up_date` trigger; `orders.status` is 1–4 with no exception/return state; no map or Data.gov.hk routing API; no `.github/workflows/`; and no Dockerfile, Render/Vercel/Fly config or HTTPS proxy. The process binds `127.0.0.1`. Future work: append-only order events, exception statuses, routing, CI, container/HTTPS deployment. Sommerville's evolution view (Chapter 9): preserve migrations, add regression tests, version schema changes.

| Commit | Change |
| --- | --- |
| `0b1220e` | `lms2` schema adaptation |
| `7d9d951` | three-role order workflow |
| `ce5505b` | single session per account |
| `03a3911` | drawer-based UI |
| `b9e0afa` | email password recovery |
| `5faad07` | HEAD: merge password-reset work |
